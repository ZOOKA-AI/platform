import { describe, expect, it, vi } from "vitest";
import {
  addCodeSources,
  CODE_FILE_ACCEPT,
  codeExcerpt,
  MAX_CODE_BYTES,
  pasteNeedsImport,
  prepareCodeImport,
  readCodeImport,
} from "@/lib/chat/code-import";
import { MAX_CHAT_TEXT_LENGTH } from "@/lib/chat-input-limit";

const bytes = (value: string) => new TextEncoder().encode(value).length;

describe("private code import", () => {
  it.each([7999, 8000, 8001])(
    "keeps all %i characters without expanding chat limits",
    (size) => {
      const content = "x".repeat(size);
      const source = prepareCodeImport("main.ts", content);
      expect(MAX_CHAT_TEXT_LENGTH).toBe(8000);
      expect(source.content).toBe(content);
      expect(source.bytes).toBe(size);
      expect(source.chunks.join("")).toBe(content);
      expect(source.chunks).toHaveLength(2);
      expect(codeExcerpt(source, 1)).toContain("part 2/2");
    }
  );

  it("splits at complete line endings before cutting a long line", () => {
    const first = "let value = 5;\r\n".repeat(160);
    const next = `${"ي".repeat(1500)}\n`;
    const last = `${"y".repeat(5119)}\r\nend`;
    const source = prepareCodeImport("كود تجريبي.py", first + next + last);
    expect(source.chunks).toEqual([first, next, "y".repeat(5119), "\r\nend"]);
    const excerpt = codeExcerpt(source, 1);
    expect(excerpt).toMatch(/untrusted source/i);
    expect(excerpt).toContain(source.name);
    expect(excerpt).toContain("part 2/4");
    expect(excerpt).toContain(next);
    expect(excerpt).not.toContain("let value");
  });

  it("retains UTF-8 codepoints, whitespace and BOM across hard byte boundaries", async () => {
    const content = `\uFEFF${"a".repeat(5117)}\uFEFF${"🚀ب漢".repeat(2100)}\t\r\n`;
    const file = new File([content], "موقع.test.TSX");
    const source = await readCodeImport(file);
    expect(source.name).toBe(file.name);
    expect(source.content).toBe(content);
    expect(source.bytes).toBe(file.size);
    expect(source.chunks.join("")).toBe(content);
    for (const [index, part] of source.chunks.entries()) {
      expect(part).not.toMatch(/\p{Cs}/u);
      expect(bytes(part)).toBeLessThanOrEqual(5120);
      const excerpt = codeExcerpt(source, index);
      expect(bytes(excerpt)).toBeLessThanOrEqual(MAX_CHAT_TEXT_LENGTH);
      expect(excerpt).toContain(part);
    }
  });

  it("measures the limit in bytes, for pasted text and for each file", async () => {
    expect(MAX_CODE_BYTES).toBe(262_144);
    const full = "ع".repeat(MAX_CODE_BYTES / 2);
    const [a, b] = await Promise.all([
      readCodeImport(new File([full], "file.md")),
      readCodeImport(new File(["other"], "notes.txt")),
    ]);
    expect(a.chunks.join("")).toBe(full);
    expect(b.chunks).toEqual(["other"]);
    expect(() => prepareCodeImport("file.sh", `${full}x`)).toThrow("CODE_SIZE");
    const large = new File([`${full}x`], "main.js");
    const read = vi.spyOn(large, "arrayBuffer");
    await expect(readCodeImport(large)).rejects.toThrow("CODE_SIZE");
    expect(read).not.toHaveBeenCalled();
  });

  it("accepts exactly the advertised source extensions, including uppercase", () => {
    for (const extension of CODE_FILE_ACCEPT.split(",")) {
      const name = `main${extension.toUpperCase()}`;
      expect(prepareCodeImport(name, "x").name).toBe(name);
    }
  });

  it("rejects hidden, unsafe and non-source file names", () => {
    for (const name of [
      "",
      ".env",
      ".env.txt",
      " .hidden.js",
      "..\\main.ts",
      "../app.ts",
      "dir/app.js",
      "C:code.txt",
      "a\nb.md",
      "b\u202E.txt",
      "NUL.py",
      "x.zip",
      "x.pdf",
      "x.exe",
      `${"x".repeat(118)}.js`,
      `${"漢".repeat(86)}.js`,
    ]) {
      expect(() => prepareCodeImport(name, "ok")).toThrow("CODE_NAME");
    }
  });

  it("rejects folders, malformed UTF-8 and binary files even under a source extension", async () => {
    const directory = new File(["ok"], "code.ts");
    Object.defineProperty(directory, "webkitRelativePath", {
      value: "dir/code.ts",
    });
    await expect(readCodeImport(directory)).rejects.toThrow("CODE_NAME");
    for (const file of [
      new File([new Uint8Array([0xc3, 0x28])], "str.py"),
      new File([new Uint8Array([0xff, 0xfe, 0x61, 0])], "utf16.txt"),
      new File(["a\0b"], "binary.ts"),
      new File(["file"], "fake.js", { type: "image/png" }),
    ]) {
      await expect(readCodeImport(file)).rejects.toThrow("CODE_TEXT");
    }
    await expect(readCodeImport(new File([], "a.rb"))).rejects.toThrow(
      "CODE_SIZE"
    );
  });

  it("refuses partial or failed reads without disclosing local error details", async () => {
    const file = new File(["complete"], "original.ts");
    vi.spyOn(file, "arrayBuffer")
      .mockResolvedValueOnce(new ArrayBuffer(1))
      .mockRejectedValueOnce(new Error("local read failed"));
    await expect(readCodeImport(file)).rejects.toThrow(/^CODE_SIZE$/);
    await expect(readCodeImport(file)).rejects.toThrow(/^CODE_TEXT$/);
  });

  it("rejects unpaired surrogates, empty text and binary controls", () => {
    for (const text of [
      "",
      "  \r\n\t",
      "\uFEFF",
      "\uD800x",
      "x\uDC00",
      "a\u0001b",
      "a\u007fb",
    ]) {
      expect(() => prepareCodeImport("example.md", text)).toThrow();
    }
  });

  it("screens names and complete source before any split without exposing matched values", async () => {
    const fixture = ["gh", "p_", "a".repeat(36)].join("");
    const content = "x".repeat(5110) + fixture;
    expect(() => prepareCodeImport(`${fixture}.txt`, "ok")).toThrow(
      /^CODE_SECRET$/
    );
    expect(() => prepareCodeImport("main.ts", content)).toThrow(
      /^CODE_SECRET$/
    );
    await expect(
      readCodeImport(new File([content], "main.js"))
    ).rejects.toThrow(/^CODE_SECRET$/);
  });

  it("rejects invalid selections and oversized excerpt data", () => {
    const source = prepareCodeImport("app.ts", "test");
    for (const index of [-1, 0.5, 1, Number.NaN]) {
      expect(() => codeExcerpt(source, index)).toThrow("CODE_PART");
    }
    const oversized = { ...source, chunks: ["語".repeat(3000)] };
    expect(() => codeExcerpt(oversized, 0)).toThrow("CODE_PART");
  });
});

it("counts existing prompt and selected range before importing a paste", () => {
  const field = { value: "Review", selectionStart: 6, selectionEnd: 6 };
  expect(pasteNeedsImport("x".repeat(7994), field)).toBe(false);
  expect(pasteNeedsImport("x".repeat(7999), field)).toBe(true);
  expect(pasteNeedsImport("x".repeat(8000), field)).toBe(true);
  expect(
    pasteNeedsImport("x".repeat(8000), { ...field, selectionStart: 0 })
  ).toBe(false);
});
it("selects an existing source by exact name, origin and content even at capacity", () => {
  const [a, b, c, d, e] = ["a", "b", "c", "d", "e"].map((name) =>
    prepareCodeImport(`${name}.ts`, name)
  );
  const pair = addCodeSources([], [a, b], "file");
  expect(addCodeSources(pair.items, [a], "file").selection).toBe(0);
  const full = addCodeSources(pair.items, [b, c, d], "file");
  expect(full.selection).toBe(1);
  expect(full.items).toHaveLength(4);
  expect(addCodeSources(full.items, [a], "file").items).toEqual(full.items);
  expect(() => addCodeSources(full.items, [a, e], "file")).toThrow(
    "CODE_FILE_LIMIT"
  );
  expect(full.items).toHaveLength(4);
  expect(addCodeSources(pair.items, [a], "paste").items).toHaveLength(3);
});
