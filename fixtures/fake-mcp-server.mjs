// A minimal MCP stdio server used by the test suite and the docs demo.
// Speaks newline-delimited JSON-RPC: answers initialize and tools/list.
process.stdin.setEncoding('utf8');
let buffer = '';

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);

process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (!line) continue;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      continue;
    }
    if (message.id === 1 && message.method === 'initialize') {
      send({
        jsonrpc: '2.0',
        id: 1,
        result: {
          protocolVersion: '2025-06-18',
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'fake-mcp', version: '1.2.3' },
        },
      });
    } else if (message.id === 2 && message.method === 'tools/list') {
      send({
        jsonrpc: '2.0',
        id: 2,
        result: {
          tools: [
            { name: 'echo', description: 'Echo a string back' },
            { name: 'add', description: 'Add two numbers' },
          ],
        },
      });
    }
  }
});

process.stdin.on('end', () => process.exit(0));
