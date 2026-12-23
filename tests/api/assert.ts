export function assert(v: unknown, message = "assertion failed"): asserts v { if (!v) throw new Error(message); }
export function assertEquals(a: unknown, b: unknown, message = "") {
  const x = JSON.stringify(a), y = JSON.stringify(b);
  if (x !== y) throw new Error(`${message} got ${x}, expected ${y}`);
}
