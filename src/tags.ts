import * as fs from 'fs';
import * as path from 'path';

let LineByLine = require('n-readlines');

export interface Tags {
    description: string;
    label: string;
    detail: string;
    filePath: string;
    pattern: string;
}

/**
 * Resolves the configured tags filename to an absolute path.
 * A fully qualified path (e.g. "C:\\tags\\.tags" or "/home/user/.tags") is used as-is.
 * Otherwise the path is resolved relative to the workspace root. On Windows a
 * leading slash/backslash (e.g. "\\local\\clangd\\.tags") is also treated as
 * relative to the workspace root, which is what users usually mean in a setting.
 */
export function resolveTagsFilePath(tagsFilename: string, workspaceRoot: string): string {
    let filename = tagsFilename && tagsFilename.trim() ? tagsFilename.trim() : '.tags';
    let isFullyQualified =
        /^[a-zA-Z]:[\\/]/.test(filename) ||
        /^[\\/]{2}/.test(filename) ||
        (process.platform !== 'win32' && filename.charAt(0) === '/');
    if (isFullyQualified) {
        return path.normalize(filename);
    }
    // Strip leading separators so that on Windows "/local/x" and "\\local\\x"
    // are resolved inside the workspace instead of at the drive root.
    return path.resolve(workspaceRoot, filename.replace(/^[\\/]+/, ''));
}

/**
 * Resolves a file name from a tags file to an absolute path.
 * Absolute file names are kept as-is. Relative ones are resolved against the
 * directory containing the tags file first (ctags writes paths relative to the
 * working directory it was run in, which is usually the tags file's folder),
 * and then against the workspace root for tags files generated from there.
 */
export function resolveTagFilePath(fileName: string, tagsDir: string, workspaceRoot: string): string {
    if (isAbsoluteFilePath(fileName)) {
        return path.normalize(fileName);
    }
    let fromTagsDir = path.resolve(tagsDir, fileName);
    if (fs.existsSync(fromTagsDir)) {
        return fromTagsDir;
    }
    let fromWorkspaceRoot = path.resolve(workspaceRoot, fileName);
    if (fs.existsSync(fromWorkspaceRoot)) {
        return fromWorkspaceRoot;
    }
    return fromTagsDir;
}

function isAbsoluteFilePath(fileName: string): boolean {
    return (
        /^[a-zA-Z]:[\\/]/.test(fileName) ||
        /^\\\\/.test(fileName) ||
        path.isAbsolute(fileName)
    );
}

export function loadTags(tagFilePath: string, workspaceRoot: string): Array<Tags> {
    let tags: Array<Tags> = [];
    let tagsDir = path.dirname(tagFilePath);
    let liner = new LineByLine(tagFilePath);
    let line;
    while (line = liner.next()) {
        let lineText = line.toString('utf8');
        if (lineText.charAt(lineText.length - 1) === '\r') {
            lineText = lineText.slice(0, -1);
        }
        let elements = lineText.split("\t");
        let tagName, fileName;
        let remainingElements = elements.filter((el, index) => {
            if (index === 0) {
                tagName = el;
                return false;
            }
            if (index === 1) {
                fileName = el;
                return false;
            }
            return true;
        });
        let remainingString = remainingElements.join("\t");
        // Strip starting (/^) and ending ($/;") characters from ctags pattern
        let pattern = remainingElements.join("\t").substring(remainingString.lastIndexOf("\/^") + 2, remainingString.lastIndexOf("$\/;\""));
        // Escape regex pattern and add ^ and $
        // See: https://stackoverflow.com/questions/3561493/is-there-a-regexp-escape-function-in-javascript/3561711#3561711
        let patternEscaped = "^" + pattern.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&') + "$";
        tags.push({
            description: "",
            label: tagName,
            detail: fileName,
            filePath: resolveTagFilePath(fileName, tagsDir, workspaceRoot),
            pattern: patternEscaped
        });
    }
    return tags;
}
