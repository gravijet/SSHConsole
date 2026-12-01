package main

import "golang.org/x/sys/windows"

// Windows-Konsole: ANSI/VT-Ausgabe einschalten, sonst erscheinen Escape-Sequenzen als Text.
func enableVT(fd int) func() {
	h := windows.Handle(fd)
	var m uint32
	if windows.GetConsoleMode(h, &m) != nil {
		return func() {}
	}
	windows.SetConsoleMode(h, m|windows.ENABLE_VIRTUAL_TERMINAL_PROCESSING|windows.DISABLE_NEWLINE_AUTO_RETURN)
	return func() { windows.SetConsoleMode(h, m) }
}
