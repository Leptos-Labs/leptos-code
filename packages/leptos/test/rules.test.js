// The rules of auto mode for commands are for bash. On Windows it asks about every command: see on-windows.ts.
if (process.platform !== "win32") await import("./rules-of-bash.js");
