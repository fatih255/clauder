Output docs/codex.gif

Set Shell bash
Set FontSize 15
Set Width 1100
Set Height 680
Set Padding 24
Set Theme "Catppuccin Mocha"
Set TypingSpeed 60ms

Hide
Type "source docs/demo/setup.sh"
Enter
Wait@60s /\$\s*$/
Show

Sleep 500ms
Type "agentseat codex add client"
Sleep 400ms
Enter
Sleep 2.5s
Type "agentseat codex list"
Sleep 400ms
Enter
Sleep 2.5s
Screenshot docs/demo/.frames/codex-list.png
Type "clear"
Enter
Sleep 300ms
Type "agentseat"
Sleep 400ms
Enter
Sleep 1.2s
Down
Sleep 600ms
Enter
Sleep 1.2s
Down
Sleep 600ms
Enter
Sleep 1.5s
Screenshot docs/demo/.frames/codex-account.png
Down
Sleep 700ms
Enter
Sleep 2s
Screenshot docs/demo/.frames/codex-resume.png
Down
Sleep 700ms
Down
Sleep 900ms
Enter
Sleep 4s
Screenshot docs/demo/.frames/codex-end.png
