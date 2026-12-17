import { type IncomingMessage, type OutgoingHttpHeaders } from 'node:http';
import { type Response } from 'express';
import { type Coding, codedTag, type CodedCache, compressible } from './static-compress.js';

// The whole answer of an upstream; it is at most MAX_BYTES, as its Content-Length said.
const bodyOf = (answer: IncomingMessage) =>
  new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    answer.on('data', (c: Buffer) => chunks.push(c));
    answer.once('end', () => (answer.complete ? resolve(Buffer.concat(chunks)) : reject()));
    answer.once('error', reject);
  });

// An app file of an upstream (C4), coded once per path and ETag. True: this answered it.
// A 304 gets the coded ETag; any other status, or a file with no ETag, goes on as sent.
export const codedAnswer =
  (res: Response, cache: CodedCache, coding: Coding, key: string) =>
  (answer: IncomingMessage, headers: OutgoingHttpHeaders): boolean => {
    const tag = headers['etag'];
    if (typeof tag !== 'string') return false;
    if (answer.statusCode === 304) headers['etag'] = codedTag(tag, coding);
    if (answer.statusCode !== 200 || !compressible(headers)) return false;
    let read = false;
    const body = () => ((read = true), bodyOf(answer));
    cache(`${key} ${tag}`, coding, body)
      .then((body) => {
        // A coded body takes no Range: the identity form keeps that.
        delete headers['accept-ranges'];
        res.writeHead(200, {
          ...headers,
          etag: codedTag(tag, coding),
          'content-encoding': coding,
          'content-length': body.length,
        });
        res.end(body);
      })
      .catch(() => res.destroy());
    // A cached form needs no body: the upstream answer is dropped.
    if (!read) answer.destroy();
    return true;
  };
