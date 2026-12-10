#!/usr/bin/env node
// clauder - the command AgentSeat started as. Kept so existing commands and scripts still work:
// `clauder [args]` is `agentseat claude [args]` and `clauder codex [args]` is `agentseat codex [args]`.
'use strict';

require('../lib/cli').run(process.argv.slice(2), { legacy: true });
