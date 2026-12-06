// A server that accepts input and never answers — used to test probe timeouts.
process.stdin.resume();
setTimeout(() => process.exit(0), 30000);
