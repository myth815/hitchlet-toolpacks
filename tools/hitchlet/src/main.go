package main

import (
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

const version = "0.1.0"

type toolReferences []string

func (t *toolReferences) String() string { return strings.Join(*t, ",") }
func (t *toolReferences) Set(value string) error {
	*t = append(*t, value)
	return nil
}

func startWorkload(args []string) error {
	if runtime.GOOS != "linux" {
		return errors.New("workload bootstrap is currently available on Linux")
	}
	flags := flag.NewFlagSet("hitchlet init", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	var required toolReferences
	flags.Var(&required, "tool", "required tool reference")
	if err := flags.Parse(args); err != nil {
		return err
	}
	workload := flags.Args()
	if len(workload) == 0 {
		return errors.New("usage: hitchlet init [--tool <tool[@version]>] -- <command> [args...]")
	}
	const directory = "/run/hitchlet-tools/bin"
	path := os.Getenv("PATH")
	prefix := directory + string(os.PathListSeparator)
	if path != directory && !strings.HasPrefix(path, prefix) {
		if err := os.Setenv("PATH", prefix+path); err != nil {
			return err
		}
	}
	for _, tool := range required {
		if _, err := requestTool("mount", tool); err != nil {
			return fmt.Errorf("startup tool %s: %w", tool, err)
		}
	}
	return execute(workload[0], workload)
}

func runTool(args []string) error {
	if len(args) < 2 || args[1] != "--" {
		return errors.New("usage: hitchlet tool run <tool[@version]> -- [args...]")
	}
	result, err := requestTool("run", args[0])
	if err != nil {
		return err
	}
	if !filepath.IsAbs(result.Command) {
		return errors.New("Runtime did not return an absolute command path")
	}
	return execute(result.Command, append([]string{result.Command}, args[2:]...))
}

func toolAction(out io.Writer, action, description string) command {
	const arguments = "<tool[@version]>"
	return command{
		name: action, description: description, arguments: arguments,
		run: func(args []string) error {
			if len(args) != 1 {
				return fmt.Errorf("usage: hitchlet tool %s %s", action, arguments)
			}
			result, err := requestTool(action, args[0])
			if err != nil {
				return err
			}
			if result.MountPath != "" {
				_, err = fmt.Fprintln(out, result.MountPath)
			}
			return err
		},
	}
}

func commands(out io.Writer) command {
	return command{
		name: "hitchlet", description: "Hitchlet workload command line.",
		children: []command{
			{name: "init", description: "Mount required tools and start a workload.",
				arguments: "[--tool <tool[@version]>] -- <command> [args...]", run: startWorkload},
			{name: "tool", description: "Manage tools in the current lease.", children: []command{
				toolAction(out, "prepare", "Check the cached tool artifact."),
				toolAction(out, "mount", "Mount and activate the selected tool."),
				{name: "run", description: "Run the active tool's entry point.",
					arguments: "<tool[@version]> -- [args...]", run: runTool},
				toolAction(out, "deactivate", "Withdraw the tool's command entries."),
				toolAction(out, "unmount", "Detach the tool from this lease."),
			}},
			{name: "version", description: "Print the Hitchlet CLI version.",
				run: func(args []string) error {
					if len(args) != 0 {
						return errors.New("usage: hitchlet version")
					}
					_, err := fmt.Fprintln(out, version)
					return err
				}},
		},
	}
}

func main() {
	root := commands(os.Stdout)
	if err := root.dispatch(os.Stdout, root.name, os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
