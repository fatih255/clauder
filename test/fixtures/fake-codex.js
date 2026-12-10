#!/usr/bin/env node
process.env.FAKE_KIND = 'codex';
require('./fake-provider.js');
