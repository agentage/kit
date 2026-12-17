import { readdir, readFile, stat } from 'node:fs/promises';
import { extname, join, relative, sep } from 'node:path';
import { type Request, type Response } from 'express';
import { codedTag, codingOf, type CodedCache, compressible } from './static-compress.js';

// A coded file of the shell's dist/, or false: the caller serves the identity form.
export type ShellCoded = (req: Request, res: Response, file: string) => Promise<boolean>;

// Only names listed in dist/ at the first call: a path never leaves the folder.
const listOf = async (dist: string): Promise<Set<string>> => {
  const all = await readdir(dist, { recursive: true, withFileTypes: true });
  const names = all
    .filter((e) => e.isFile() && !e.name.startsWith('.'))
    .map((e) => relative(dist, join(e.parentPath, e.name)).split(sep).join('/'));
  return new Set(names);
};

const nameOf = (path: string) => {
  try {
    return decodeURIComponent(path.replace(/^\/+/, ''));
  } catch {
    return '';
  }
};

// The ETag of serve-static for the same file, with the coding added.
const plainTagOf = (size: number, mtime: Date) =>
  `W/"${size.toString(16)}-${mtime.getTime().toString(16)}"`;

export const shellCoded = (dir: string, cache: CodedCache): ShellCoded => {
  const dist = join(dir, 'dist');
  let list: Promise<Set<string>> | undefined;
  return async (req, res, path) => {
    res.vary('Accept-Encoding');
    const coding = codingOf(req);
    const name = nameOf(path);
    if (!coding || !(await (list ??= listOf(dist))).has(name)) return false;
    const file = join(dist, name);
    const { size, mtime } = await stat(file);
    const type = res.type(extname(name)).get('Content-Type');
    if (!compressible({ 'content-type': type, 'content-length': size })) return false;
    const tag = plainTagOf(size, mtime);
    res.set({ ETag: codedTag(tag, coding), 'Last-Modified': mtime.toUTCString() });
    if (req.fresh) {
      res.status(304).end();
      return true;
    }
    const body = await cache(`${file} ${tag}`, coding, () => readFile(file));
    res.set({ 'Content-Encoding': coding, 'Content-Length': String(body.length) }).end(body);
    return true;
  };
};
