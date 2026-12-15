import dns from 'node:dns';
dns.setDefaultResultOrder('ipv4first');

import { env } from './config/env.mjs';
import { createApp } from './app.mjs';

const { fastify, broadcaster } = createApp();

broadcaster.start();
broadcaster.pools.start();
broadcaster.briefings.start();

fastify.listen({ port: env.port, host: '127.0.0.1' }, (err, address) => {
  if (err) {
    console.error(err);
    process.exit(1);
  }
  console.log(`AfterHours market engine listening at ${address}`);
});

const shutdown = async () => {
  broadcaster.stop();
  await fastify.close();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
