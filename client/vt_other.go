//go:build !windows

package main

func enableVT(int) func() { return func() {} }
