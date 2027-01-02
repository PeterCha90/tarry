/**
 * Runs something once a frame so that an error in it does not leave things as they were half done: `recover` is
 * called, and the error is logged the first time only.
 */
export function createContainment(recover: () => void, log: (error: unknown) => void) {
  const said = new Set<string>();
  const tell = (error: unknown) => {
    const what = String(error);
    if (said.has(what)) return;
    said.add(what);
    log(error);
  };
  return <T>(work: () => T, instead: T): T => {
    try {
      return work();
    } catch (error) {
      tell(error);
      try {
        recover();
      } catch (again) {
        tell(again);
      }
      return instead;
    }
  };
}
