import { describe, expect, test } from "bun:test";
import { ReceiveBuffer } from "../src/core/receive-buffer.js";

describe("dati ricevuti a pezzi", () => {
  test("unisce i pezzi solo quando ci sono tutti i byte attesi", () => {
    const incoming = new ReceiveBuffer();
    const first = incoming.add(Buffer.from("ab"))!;
    incoming.keep(first, 6);
    expect(incoming.add(Buffer.from("cd"))).toBeUndefined();
    expect(incoming.size).toBe(4);
    expect(incoming.add(Buffer.from("efg"))?.toString()).toBe("abcdefg");
  });

  test("dopo un messaggio conserva solo il resto", () => {
    const incoming = new ReceiveBuffer();
    incoming.add(Buffer.from("messaggio+resto"));
    incoming.keep(Buffer.from("resto"), 0);
    expect(incoming.size).toBe(5);
    expect(incoming.add(Buffer.from("!"))?.toString()).toBe("resto!");
  });
});
