Output docs/list.gif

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
Type "agentseat claude list"
Sleep 400ms
Enter
Sleep 2.5s
Screenshot docs/list.png
Sleep 1s
Type "agentseat claude me"
Sleep 400ms
Enter
Sleep 4s
Screenshot docs/demo/.frames/list-end.png
