#!/usr/bin/env node
process.env.FAKE_KIND = 'claude';
require('./fake-provider.js');
