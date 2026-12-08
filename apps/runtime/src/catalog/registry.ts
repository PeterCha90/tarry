import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { cp, lstat, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  CatalogView,
  McpServerSpec,
  McpView,
  SkillSource,
  SkillView,
} from '@tarry/shared';
import { errMessage, type Logger } from '../log.js';
import { codexSupports } from '../engines/codexConfig.js';
import { buildPluginRoot, type RunCapabilities, type RunSkill } from './active.js';
import { detectEgo, EGO_SKILL_NAME, findMcp, findSkills } from './discover.js';
import { defaultDownload, githubOrigin, parseGithubSource, stageGithubSkill } from './github.js';
import { parseSkillMd } from './skillmd.js';
import { CatalogError, NAME_RE, type Registry, type RegistryMcp, registrySchema } from './types.js';

export { CatalogError, NAME_RE } from './types.js';
export { parseSkillMd } from './skillmd.js';

const RESERVED_MCP = 'tarry';

export interface StagedSkill {
  name: string;
  description: string;
  source: SkillSource;
  origin: string;
  dir: string;
  cleanup(): Promise<void>;
}

export interface CatalogOptions {
  agentDir: string;
  homeDir: string;
  stateDir: string;
  log: Logger;
  download?: (url: string) => Promise<Buffer>;
  /** PATH used to look for ego-browser; defaults to process.env.PATH. */
  pathEnv?: string;
}

interface SkillSwap {
  discardOld(): Promise<void>;
  rollback(): Promise<void>;
}

const emptyRegistry = (): Registry => ({ v: 1, skills: {}, mcp: {} });
const suffix = () => randomBytes(6).toString('hex');

export class Catalog {
  private chain: Promise<unknown> = Promise.resolve();
  private readonly listeners = new Set<() => void>();
  // skillDir() is synchronous, so ego folders are remembered from the last registry load or list().
  // Replaced wholesale (never cleared) so a sync skillDir() never sees a half-built map.
  private egoDirs = new Map<string, string>();
  private egoLoaded = false;
  private egoChecked = false;

  constructor(private readonly o: CatalogOptions) {}

  // --- reads ---------------------------------------------------------------

  list(): Promise<CatalogView> {
    return this.serialize(async () => {
      const reg = await this.load();
      await this.autoAddEgo(reg);
      const found = await this.findElsewhere(reg);
      return {
        skills: await Promise.all(Object.entries(reg.skills).map(([name, e]) => this.skillView(name, e))),
        mcp: Object.entries(reg.mcp).map(([name, e]) => mcpView(name, e)),
        found,
        builtin: [],
      };
    });
  }

  /**
   * What the next engine run may use. Reads only the registry and the enabled skills' SKILL.md files (no
   * scan of the PC), so it is cheap enough to call before every run.
   */
  prepareRun(): Promise<RunCapabilities> {
    return this.serialize(async () => {
      const reg = await this.load();
      // One PATH scan per Catalog instance: list() repeats it, a chat run must not.
      if (!this.egoChecked) {
        await this.autoAddEgo(reg).catch((e) => this.o.log.warn('ego detection failed', { error: errMessage(e) }));
      }
      const skills: RunSkill[] = [];
      for (const [name, e] of Object.entries(reg.skills)) {
        if (!e.enabled || !NAME_RE.test(name)) continue;
        const dir = this.skillDir(name);
        try {
          const md = parseSkillMd(await readFile(join(dir, 'SKILL.md'), 'utf8'));
          skills.push({ name, description: md.description, dir });
        } catch {
          // folder gone or SKILL.md unreadable: list() reports it as missing, the run just goes without it
        }
      }
      const mcpServers: Record<string, McpServerSpec> = {};
      for (const [name, { enabled, source: _s, installedAt: _i, ...spec }] of Object.entries(reg.mcp)) {
        if (enabled && name !== RESERVED_MCP) mcpServers[name] = spec as McpServerSpec;
      }
      return {
        pluginRoot: await buildPluginRoot(this.o.stateDir, skills, this.o.log),
        skills,
        mcpServers,
        egoBrowser: skills.some((s) => s.name === EGO_SKILL_NAME),
      };
    });
  }

  skillDir(name: string): string {
    if (!this.egoLoaded) this.loadEgoDirsSync();
    const ego = this.egoDirs.get(name);
    if (ego) return ego;
    return join(this.o.agentDir, 'skills', name);
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  // --- skills --------------------------------------------------------------

  async stageSkill(source: string): Promise<StagedSkill> {
    const gh = parseGithubSource(source);
    if (gh) {
      const staged = await stageGithubSkill(gh, this.o.download ?? defaultDownload, this.o.log);
      return { ...staged, source: 'github', origin: githubOrigin(gh) };
    }
    return this.stageLocal(source);
  }

  installSkill(source: string, o: { replace?: boolean } = {}): Promise<SkillView> {
    return this.stageSkill(source).then(async (staged) => {
      try {
        return await this.commitSkill(staged, o);
      } finally {
        await staged.cleanup();
      }
    });
  }

  commitSkill(staged: StagedSkill, o: { replace?: boolean } = {}): Promise<SkillView> {
    let swap: SkillSwap | undefined;
    return this.mutate(async (reg) => {
      const { name } = staged;
      assertName(name);
      if (reg.skills[name] && !o.replace) throw new CatalogError(`Skill "${name}" already exists`, 'exists');
      const entry = { enabled: true, source: staged.source, origin: staged.origin, installedAt: new Date().toISOString() };
      swap = await this.placeSkillFolder(staged.dir, name, o.replace === true);
      reg.skills[name] = entry;
      return entry;
    }).then(
      async (entry) => {
        // The new skill is already live; a stuck leftover must not turn that into a failure.
        await swap?.discardOld().catch((e) => this.o.log.warn('could not remove replaced skill folder', { name: staged.name, error: errMessage(e) }));
        return this.skillView(staged.name, entry);
      },
      async (e) => {
        await swap?.rollback();
        throw e;
      },
    );
  }

  removeSkill(name: string): Promise<void> {
    let aside: string | undefined;
    return this.mutate(
      (reg) => {
        const entry = reg.skills[name];
        if (!entry) throw new CatalogError(`Skill "${name}" not found`, 'not_found');
        delete reg.skills[name];
        if (entry.source === 'ego') {
          reg.egoDismissed = true;
          this.rememberEgo(reg);
        }
        return entry;
      },
      // Runs inside the serialized step once the registry is saved. Renaming (not deleting) here frees the
      // name for a queued install; the slow delete below only ever touches the renamed folder.
      async (entry) => {
        // 'ego' skills live in someone else's folder; only the registry entry is ours.
        if (entry.source === 'ego') return;
        const moved = join(this.o.agentDir, 'skills', `.old-${suffix()}`);
        try {
          await rename(this.skillDir(name), moved);
          aside = moved;
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
            this.o.log.warn('could not move skill folder aside', { name, error: errMessage(e) });
          }
        }
      },
    ).then(async () => {
      if (!aside) return;
      await rm(aside, { recursive: true, force: true }).catch((e) =>
        this.o.log.warn('could not remove skill folder', { name, error: errMessage(e) }),
      );
    });
  }

  async importFound(kind: 'skill' | 'mcp', name: string): Promise<SkillView | McpView> {
    if (kind === 'skill') {
      const hit = (await findSkills(this.o.homeDir)).find((s) => s.name === name);
      if (!hit) throw new CatalogError(`No skill "${name}" found on this PC`, 'not_found');
      const staged = await this.stageSkill(hit.path);
      return this.commitSkill({ ...staged, source: 'claude-code' });
    }
    const hit = (await findMcp(this.o.homeDir)).find((m) => m.name === name);
    if (!hit) throw new CatalogError(`No MCP server "${name}" found on this PC`, 'not_found');
    return this.addMcp(name, hit.spec, { source: 'claude-code' });
  }

  // --- MCP -----------------------------------------------------------------

  addMcp(
    name: string,
    spec: McpServerSpec,
    o: { replace?: boolean; source?: 'manual' | 'claude-code' } = {},
  ): Promise<McpView> {
    return this.mutate((reg) => {
      assertName(name);
      if (name === RESERVED_MCP) throw new CatalogError(`"${RESERVED_MCP}" is reserved`, 'reserved');
      if (reg.mcp[name] && !o.replace) throw new CatalogError(`MCP server "${name}" already exists`, 'exists');
      const entry = { ...spec, enabled: true, source: o.source ?? 'manual', installedAt: new Date().toISOString() };
      reg.mcp[name] = entry;
      return mcpView(name, entry);
    });
  }

  removeMcp(name: string): Promise<void> {
    return this.mutate((reg) => {
      if (!reg.mcp[name]) throw new CatalogError(`MCP server "${name}" not found`, 'not_found');
      delete reg.mcp[name];
    });
  }

  // --- shared --------------------------------------------------------------

  setEnabled(kind: 'skill' | 'mcp', name: string, enabled: boolean): Promise<void> {
    return this.mutate((reg) => {
      const entry = kind === 'skill' ? reg.skills[name] : reg.mcp[name];
      if (!entry) throw new CatalogError(`${kind === 'skill' ? 'Skill' : 'MCP server'} "${name}" not found`, 'not_found');
      entry.enabled = enabled;
    });
  }

  // --- internals -----------------------------------------------------------

  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  /** Load, change, save and notify as one step; a throw leaves the file and listeners untouched. */
  private mutate<T>(fn: (reg: Registry) => T | Promise<T>, afterSave?: (result: T) => Promise<void>): Promise<T> {
    return this.serialize(async () => {
      const reg = await this.load();
      const result = await fn(reg);
      await this.save(reg);
      await afterSave?.(result);
      this.notify();
      return result;
    });
  }

  private notify(): void {
    for (const cb of this.listeners) {
      try {
        cb();
      } catch (e) {
        this.o.log.warn('catalog change listener failed', { error: errMessage(e) });
      }
    }
  }

  /** skillDir() is sync and may be the first call on a new instance, so read the file directly. */
  private loadEgoDirsSync(): void {
    this.egoLoaded = true;
    try {
      this.rememberEgo(registrySchema.parse(JSON.parse(readFileSync(this.registryFile, 'utf8'))));
    } catch {
      // Missing or broken file means no ego entries; load() deals with a broken file later.
    }
  }

  /** Adds the ego skill to the registry when it is installed and the user has not removed it. */
  private async autoAddEgo(reg: Registry): Promise<void> {
    this.egoChecked = true;
    if (reg.skills[EGO_SKILL_NAME] || reg.egoDismissed) return;
    const ego = await detectEgo(this.o.homeDir, this.o.pathEnv ?? process.env.PATH);
    if (!ego) return;
    reg.skills[EGO_SKILL_NAME] = { enabled: true, source: 'ego', origin: ego.dir, installedAt: new Date().toISOString() };
    this.rememberEgo(reg);
    await this.save(reg);
    this.notify();
  }

  private rememberEgo(reg: Registry): void {
    this.egoDirs = new Map(
      Object.entries(reg.skills).flatMap(([name, e]): Array<[string, string]> => (e.source === 'ego' ? [[name, e.origin]] : [])),
    );
  }

  private get registryFile(): string {
    return join(this.o.agentDir, 'registry.json');
  }

  private async load(): Promise<Registry> {
    this.egoLoaded = true;
    let text: string;
    try {
      text = await readFile(this.registryFile, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
        this.egoDirs = new Map();
        return emptyRegistry();
      }
      throw e;
    }
    try {
      const reg = registrySchema.parse(JSON.parse(text));
      this.rememberEgo(reg);
      return reg;
    } catch (e) {
      const broken = `${this.registryFile}.broken-${Date.now()}`;
      const moved = await rename(this.registryFile, broken).then(
        () => true,
        () => false,
      );
      this.egoDirs = new Map();
      this.o.log.warn('registry file unreadable, starting empty', { moved: moved ? broken : null, error: errMessage(e) });
      return emptyRegistry();
    }
  }

  private async save(reg: Registry): Promise<void> {
    await mkdir(this.o.agentDir, { recursive: true, mode: 0o700 });
    const tmp = `${this.registryFile}.tmp-${suffix()}`;
    try {
      await writeFile(tmp, `${JSON.stringify(reg, null, 2)}\n`, { mode: 0o600 });
      await rename(tmp, this.registryFile);
    } catch (e) {
      await rm(tmp, { force: true });
      throw e;
    }
  }

  private async findElsewhere(reg: Registry): Promise<CatalogView['found']> {
    const [skills, mcp] = await Promise.all([findSkills(this.o.homeDir), findMcp(this.o.homeDir)]);
    return {
      skills: skills.filter((s) => !reg.skills[s.name]),
      // The spec carries secrets, so it is stripped before leaving the catalog.
      mcp: mcp.filter((m) => !reg.mcp[m.name] && m.name !== RESERVED_MCP).map(({ spec: _spec, ...m }) => m),
    };
  }

  private async skillView(name: string, e: Registry['skills'][string]): Promise<SkillView> {
    const view: SkillView = { name, description: '', enabled: e.enabled, source: e.source, origin: e.origin };
    try {
      const md = parseSkillMd(await readFile(join(this.skillDir(name), 'SKILL.md'), 'utf8'));
      view.description = md.description;
    } catch {
      view.missing = true;
    }
    return view;
  }

  private async stageLocal(source: string): Promise<StagedSkill> {
    let text: string;
    try {
      text = await readFile(join(source, 'SKILL.md'), 'utf8');
    } catch {
      throw new CatalogError(`"${source}" is not a skill folder (no SKILL.md)`, 'bad_skill');
    }
    const md = parseSkillMd(text);
    assertName(md.name);
    return { name: md.name, description: md.description, source: 'local', origin: source, dir: source, cleanup: async () => {} };
  }

  /**
   * Copies into a sibling temp folder, then renames into place so a half-copied skill is never
   * visible. With replace, the old folder moves aside first and is only deleted by discardOld().
   */
  private async placeSkillFolder(from: string, name: string, replace: boolean): Promise<SkillSwap> {
    const skillsDir = join(this.o.agentDir, 'skills');
    await mkdir(skillsDir, { recursive: true, mode: 0o700 });
    const target = this.skillDir(name);
    const fresh = join(skillsDir, `.tmp-${suffix()}`);
    const aside = join(skillsDir, `.old-${suffix()}`);
    let movedAside = false;
    try {
      await cp(from, fresh, { recursive: true, filter: async (src) => !(await lstat(src)).isSymbolicLink() });
      if (await exists(target)) {
        if (!replace) throw new CatalogError(`Skill "${name}" already exists`, 'exists');
        await rename(target, aside);
        movedAside = true;
      }
      // A symlinked SKILL.md or root is skipped by the copy; refuse rather than install an empty skill.
      if (!(await exists(join(fresh, 'SKILL.md')))) {
        throw new CatalogError('Skill folder has no regular SKILL.md file', 'bad_skill');
      }
      await rename(fresh, target);
    } catch (e) {
      await rm(fresh, { recursive: true, force: true });
      if (movedAside) await rename(aside, target).catch(() => undefined);
      throw e;
    }
    return {
      discardOld: () => rm(aside, { recursive: true, force: true }),
      // Runs when the registry write fails after the folder is already in place.
      rollback: async () => {
        await rm(target, { recursive: true, force: true });
        if (movedAside) await rename(aside, target);
      },
    };
  }
}

function assertName(name: string): void {
  if (!NAME_RE.test(name)) throw new CatalogError(`Invalid name "${name}"`, 'invalid_name');
}

async function exists(p: string): Promise<boolean> {
  return stat(p).then(
    () => true,
    () => false,
  );
}

function mcpView(name: string, e: RegistryMcp): McpView {
  return {
    name,
    type: e.type,
    enabled: e.enabled,
    source: e.source,
    target: e.type === 'stdio' ? e.command : stripQuery(e.url),
    codex: codexSupports(e),
  };
}

function stripQuery(url: string): string {
  try {
    const u = new URL(url);
    u.search = '';
    u.hash = '';
    return u.toString();
  } catch {
    return url.split(/[?#]/)[0] ?? url;
  }
}
