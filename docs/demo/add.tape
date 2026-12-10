Output docs/add.gif

Set Shell bash
Set FontSize 15
Set Width 1100
Set Height 560
Set Padding 24
Set Theme "Catppuccin Mocha"
Set TypingSpeed 60ms

Hide
Type "source docs/demo/setup.sh"
Enter
Wait@60s /\$\s*$/
Show

Sleep 500ms
Type "agentseat claude add carol"
Enter
Sleep 800ms
Type@20ms "sk-ant-oat01-demo-carol"
Sleep 500ms
Enter
Sleep 600ms
Type "client work"
Enter
Sleep 1.2s
Type "agentseat claude carol"
Sleep 400ms
Enter
Sleep 4s
Screenshot docs/demo/.frames/add-end.png
