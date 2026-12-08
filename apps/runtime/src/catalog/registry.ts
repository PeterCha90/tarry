import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { cp, lstat, mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  CatalogView,
  McpServerSpec,
  McpView,
  SkillSource,
  SkillView,
} from '@tarry/shared';
import { errMessage, type Logger } from '../log.js';
import { buildPluginRoot, type RunCapabilities, type RunSkill } from './active.js';
import { detectEgo, EGO_SKILL_NAME, findMcp, findSkills } from './discover.js';
import { defaultDownload, githubOrigin, parseGithubSource, stageGithubSkill } from './github.js';
import { parseSkillMd } from './skillmd.js';
import { codexSupports, mcpTarget } from './target.js';
import { CatalogError, NAME_RE, type Registry, type RegistryMcp, registrySchema } from './types.js';

export { CatalogError, NAME_RE } from './types.js';
export { parseSkillMd } from './skillmd.js';

const RESERVED_MCP = 'tarry';
// Typing /mcp runs Tarry's own command, so a skill with that name could never be called.
const RESERVED_SKILLS = new Set(['mcp']);
// Same bounds the GitHub path applies to an unpacked archive.
const MAX_LOCAL_BYTES = 200 * 1024 * 1024;
const MAX_LOCAL_ENTRIES = 5000;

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
  /** Test seam: how a skill folder is copied into the skills folder. */
  copyDir?: (from: string, to: string) => Promise<void>;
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
  private egoInstalled = false;

  constructor(private readonly o: CatalogOptions) {}

  // --- reads ---------------------------------------------------------------

  list(): Promise<CatalogView> {
    return this.serialize(async () => {
      const reg = await this.load();
      await this.autoAddEgo(reg);
      return {
        reg,
        skills: await Promise.all(Object.entries(reg.skills).map(([name, e]) => this.skillView(name, e))),
        mcp: Object.entries(reg.mcp).map(([name, e]) => mcpView(name, e)),
      };
      // Scanning the PC (~/.claude.json, ~/.claude/skills) must not hold up runs queued behind this call.
    }).then(async ({ reg, skills, mcp }) => ({ skills, mcp, found: await this.findElsewhere(reg), builtin: [] }));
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
        egoInstalled: this.egoInstalled,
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
      try {
        assertSkillName(staged.name);
      } catch (e) {
        await staged.cleanup();
        throw e;
      }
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

  async commitSkill(staged: StagedSkill, o: { replace?: boolean } = {}): Promise<SkillView> {
    const { name } = staged;
    assertSkillName(name);
    const skillsDir = join(this.o.agentDir, 'skills');
    await mkdir(skillsDir, { recursive: true, mode: 0o700 });
    // The slow part happens here, outside the serialized step, so runs and other changes are not held up.
    const fresh = join(skillsDir, `.tmp-${suffix()}`);
    let swap: SkillSwap | undefined;
    try {
      await (this.o.copyDir ?? copySkillDir)(staged.dir, fresh);
      // A symlinked SKILL.md or root is skipped by the copy; refuse rather than install an empty skill.
      if (!(await lstat(join(fresh, 'SKILL.md')).then((st) => st.isFile(), () => false))) {
        throw new CatalogError('Skill folder has no regular SKILL.md file', 'bad_skill');
      }
      const entry = await this.mutate(
        async (reg) => {
          if (reg.skills[name] && !o.replace) throw new CatalogError(`Skill "${name}" already exists`, 'exists');
          const entry = { enabled: true, source: staged.source, origin: staged.origin, installedAt: new Date().toISOString() };
          swap = await this.placeSkillFolder(fresh, name, o.replace === true);
          reg.skills[name] = entry;
          return entry;
        },
        undefined,
        // Inside the step, so a queued change never sees the half-undone folder.
        async () => {
          await swap?.rollback();
        },
      );
      // The new skill is already live; a stuck leftover must not turn that into a failure.
      await swap?.discardOld().catch((e) => this.o.log.warn('could not remove replaced skill folder', { name, error: errMessage(e) }));
      return await this.skillView(name, entry);
    } catch (e) {
      await rm(fresh, { recursive: true, force: true }).catch(() => undefined);
      throw e;
    }
  }

  removeSkill(name: string): Promise<void> {
    let aside: string | undefined;
    return this.mutate(
      (reg) => {
        const entry = reg.skills[name];
        if (!entry) throw new CatalogError(`Skill "${name}" not found`, 'not_found');
        delete reg.skills[name];
        if (entry.source === 'ego') reg.egoDismissed = true;
        return entry;
      },
      // Runs inside the serialized step once the registry is saved. Renaming (not deleting) here frees the
      // name for a queued install; the slow delete below only ever touches the renamed folder.
      async (entry) => {
        // 'ego' skills live in someone else's folder; only the registry entry is ours.
        if (entry.source === 'ego') return;
        const moved = join(this.o.agentDir, 'skills', `.old-${suffix()}`);
        try {
          await rename(join(this.o.agentDir, 'skills', name), moved);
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
  private mutate<T>(
    fn: (reg: Registry) => T | Promise<T>,
    afterSave?: (result: T) => Promise<void>,
    onFailure?: () => Promise<void>,
  ): Promise<T> {
    return this.serialize(async () => {
      const reg = await this.load();
      let result: T;
      try {
        result = await fn(reg);
        await this.save(reg);
      } catch (e) {
        await onFailure?.().catch((err) => this.o.log.warn('could not undo a failed change', { error: errMessage(err) }));
        throw e;
      }
      // Only a saved registry may change where skillDir() points.
      this.rememberEgo(reg);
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

  /**
   * Adds the ego skill to the registry when it is installed and the user has not removed it, and learns
   * whether ego lite is installed at all (for the "install it" hint). The PATH scan is repeated only while
   * an entry could still be added.
   */
  private async autoAddEgo(reg: Registry): Promise<void> {
    if (reg.skills[EGO_SKILL_NAME]?.source === 'ego') {
      this.egoChecked = true;
      this.egoInstalled = true;
      return;
    }
    const wouldAdd = !reg.skills[EGO_SKILL_NAME] && !reg.egoDismissed;
    if (this.egoChecked && !wouldAdd) return;
    this.egoChecked = true;
    const ego = await detectEgo(this.o.homeDir, this.o.pathEnv ?? process.env.PATH);
    this.egoInstalled = ego !== null;
    if (!ego || !wouldAdd) return;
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
      // JSON.parse messages quote the file, which may hold secrets: only the error type is logged.
      this.o.log.warn('registry file unreadable, starting empty', { moved: moved ? broken : null, errorName: e instanceof Error ? e.name : 'unknown' });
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
      mcp: mcp.filter((m) => !reg.mcp[m.name] && m.name !== RESERVED_MCP).map(({ spec, ...m }) => ({ ...m, target: mcpTarget(spec) })),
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
    // ~/.claude/skills/<x> is often a symlink; the copy filter refuses a symlinked root, so resolve it first.
    let dir: string;
    let text: string;
    try {
      dir = await realpath(source);
      text = await readFile(join(dir, 'SKILL.md'), 'utf8');
    } catch {
      throw new CatalogError(`"${source}" is not a skill folder (no SKILL.md)`, 'bad_skill');
    }
    const md = parseSkillMd(text);
    assertSkillName(md.name);
    await assertWithinCaps(dir);
    return { name: md.name, description: md.description, source: 'local', origin: source, dir, cleanup: async () => {} };
  }

  /**
   * Moves the already copied folder into place. With replace, the old folder moves aside first and is only
   * deleted by discardOld(). Only ever touches `<agentDir>/skills`: an ego skill lives in ego lite's own folder.
   */
  private async placeSkillFolder(fresh: string, name: string, replace: boolean): Promise<SkillSwap> {
    const skillsDir = join(this.o.agentDir, 'skills');
    const target = join(skillsDir, name);
    const aside = join(skillsDir, `.old-${suffix()}`);
    let movedAside = false;
    try {
      if (await exists(target)) {
        if (!replace) throw new CatalogError(`Skill "${name}" already exists`, 'exists');
        await rename(target, aside);
        movedAside = true;
      }
      await rename(fresh, target);
    } catch (e) {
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

async function copySkillDir(from: string, to: string): Promise<void> {
  await cp(from, to, { recursive: true, filter: async (src) => !(await lstat(src)).isSymbolicLink() });
}

/** Counts what the copy would take; symlinks are counted but not followed (the copy skips them). */
async function assertWithinCaps(root: string): Promise<void> {
  let entries = 0;
  let bytes = 0;
  const walk = async (dir: string): Promise<void> => {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      if (++entries > MAX_LOCAL_ENTRIES) throw new CatalogError(`Skill folder has more than ${MAX_LOCAL_ENTRIES} entries`, 'too_large');
      const p = join(dir, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.isFile()) {
        bytes += (await lstat(p)).size;
        if (bytes > MAX_LOCAL_BYTES) throw new CatalogError('Skill folder is larger than 200 MB', 'too_large');
      }
    }
  };
  await walk(root);
}

function assertSkillName(name: string): void {
  assertName(name);
  if (RESERVED_SKILLS.has(name)) throw new CatalogError(`"${name}" is reserved`, 'reserved');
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
    target: mcpTarget(e),
    codex: codexSupports(e),
  };
}
