// Loom host half, shared imports.
//
// Every part of src/host/ is concatenated (in filename order) into a single ES
// module, so the import statements must stay in this first part. Nothing here
// imports a @deepseek-ai/* package on purpose: a published plugin must never
// resolve the harness internals from the profile's node_modules.
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, open, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
