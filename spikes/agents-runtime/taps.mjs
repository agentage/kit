import { createServer, request } from 'node:http';
import { connect } from 'node:net';

const listen = (server) =>
  new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server.address().port)));

/** A CONNECT proxy that counts the tunnels per host; it does not open TLS. */
export const egressTap = async (hosts) => {
  const count = (host) => hosts.set(host, (hosts.get(host) ?? 0) + 1);
  const server = createServer((req, res) => {
    count(`plain ${req.method} ${req.url}`);
    res.writeHead(502).end();
  });
  server.on('connect', (req, client, head) => {
    count(req.url);
    const { hostname, port } = new URL(`http://${req.url}`);
    const up = connect(Number(port || 443), hostname, () => {
      client.write('HTTP/1.1 200 OK\r\n\r\n');
      up.write(head);
      up.pipe(client).pipe(up);
    });
    up.on('error', () => client.destroy());
    client.on('error', () => up.destroy());
  });
  return { port: await listen(server), close: () => server.close() };
};

/** A recorder before the MCP endpoint: one line per request, with what the host guard reads. */
export const mcpTap = async (target, lines) => {
  const to = new URL(target);
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const rpc = body.length ? JSON.parse(body) : {};
    const { origin, accept, 'sec-fetch-site': site } = req.headers;
    const version = req.headers['mcp-protocol-version'];
    const headers = { ...req.headers, host: to.host };
    const up = request(to, { method: req.method, headers }, (answer) => {
      const { method: rpcMethod, params } = rpc;
      const seen = { rpc: rpcMethod, tool: params?.name, status: answer.statusCode };
      lines.push({
        http: req.method,
        ...seen,
        host: req.headers.host,
        origin,
        site,
        accept,
        version,
      });
      res.writeHead(answer.statusCode, answer.headers);
      answer.pipe(res);
    });
    up.end(body);
  });
  const port = await listen(server);
  return { url: `http://127.0.0.1:${port}${to.pathname}`, close: () => server.close() };
};
