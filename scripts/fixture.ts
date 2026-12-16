import { deflateSync } from "node:zlib"

function uint(n: number) {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(n >>> 0)
  return b
}

function chunk(name: string, data: Buffer) {
  const body = Buffer.concat([Buffer.from(name), data])
  return Buffer.concat([uint(data.length), body, uint(Bun.hash.crc32(body))])
}

// Deliberately omit the image contents from the test prompt and filename.
export function picture() {
  const header = Buffer.concat([uint(300), uint(120), Buffer.from([8, 2, 0, 0, 0])])
  const row = Buffer.concat([Buffer.from([0]), ...["0000ff", "ffff00", "ff0000"].map(hex => Buffer.from(hex.repeat(100), "hex"))])
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(Array(120).fill(row)))), chunk("IEND", Buffer.alloc(0))])
}
