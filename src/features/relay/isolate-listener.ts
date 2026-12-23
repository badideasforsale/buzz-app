// A view must not interrupt a writer check or mask its result.
export function isolateListener<Args extends unknown[]>(
  listener: (...args: Args) => void,
): (...args: Args) => void {
  return (...args) => {
    try {
      listener(...args);
    } catch (error) {
      if (typeof globalThis.reportError === "function")
        globalThis.reportError(error);
      else console.error(error);
    }
  };
}
