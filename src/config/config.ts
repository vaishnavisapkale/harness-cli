import { dirname, join } from "path";
import { homedir } from "os";
import { AppConfig } from "../types";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "fs";

export const CONFIG_DIR = join(homedir(), ".harness");
const CONFIG_FILE = join(CONFIG_DIR, "config.json");

const DEFAULT_CONFIG: AppConfig = {
    providers: {},
    defaultProvider: null
}

// For API keys and chats: only the current user can read the result. Writing a temporary
// file and renaming it means a crash can't leave a half-written file behind.
export function writePrivate(path: string, text: string) {
    const target = existsSync(path) ? realpathSync(path) : path;
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    chmodSync(dirname(path), 0o700);
    const tmp = `${target}.${process.pid}.tmp`;
    writeFileSync(tmp, text, { mode: 0o600 });
    renameSync(tmp, target);
}

export function load_config(): AppConfig {

    if (!existsSync(CONFIG_FILE)) {
        return DEFAULT_CONFIG;
    }
    // Older versions saved this file readable by every user on the machine.
    if (statSync(CONFIG_FILE).mode & 0o077) {
        try { chmodSync(CONFIG_FILE, 0o600); } catch { /* not ours to change */ }
    }
    const raw = readFileSync(CONFIG_FILE, "utf-8");
    return JSON.parse(raw);
}


export function save_config(config: AppConfig) {
    writePrivate(CONFIG_FILE, JSON.stringify(config, null, 2))
}
