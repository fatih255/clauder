# Sourced (hidden) at the start of every recording, inside the container record.sh starts.
#
# The demos run AgentSeat for real, in a real terminal, against stand-in `claude` and `codex`
# commands (docs/demo/stand-ins). They answer login checks, sign-ins and the background-session
# list the way the real CLIs do, and when a session starts they print what they were started
# with. No real token, login or conversation is ever used or shown.

export AGENTSEAT_HOME=/tmp/agentseat-demo
export TERM=xterm-256color
export PS1='\[\e[38;2;217;119;87m\]$\[\e[0m\] '
rm -rf "$AGENTSEAT_HOME" /tmp/demo-bin /tmp/demo-bg.json ~/.claude ~/.codex
mkdir -p /tmp/demo-bin
export PATH="/tmp/demo-bin:$PATH"
for c in claude codex; do
  ln -sf /src/docs/demo/stand-ins/$c.js /tmp/demo-bin/$c
done
ln -sf /src/bin/agentseat.js /tmp/demo-bin/agentseat
ln -sf /src/bin/clauder.js /tmp/demo-bin/clauder

mkdir -p ~/projects/my-app && cd ~/projects/my-app
git init -q -b main 2>/dev/null

echo "sk-ant-oat01-demo-alice" | agentseat claude add alice >/dev/null
echo "sk-ant-oat01-demo-bob" | agentseat claude add bob >/dev/null
node -e '
const f=process.env.AGENTSEAT_HOME+"/accounts.json",d=require(f);
d.accounts.alice.note="work";d.accounts.bob.note="side project";
require("fs").writeFileSync(f,JSON.stringify(d,null,2));'
# two Codex profiles, signed in through the stand-in's `codex login`
agentseat codex add work >/dev/null 2>&1
agentseat codex add personal >/dev/null 2>&1
node /src/docs/demo/conversations.js
clear
