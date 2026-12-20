'use strict';
// The module 'vscode' contains the VS Code extensibility API
// Import the module and reference it with the alias vscode in your code below
import * as vscode from 'vscode';
import { loadTags, resolveTagsFilePath, Tags } from './tags';

var split = require('split')
    , EventEmitter = require('events').EventEmitter;

var fileGrep = function (stream, reg) {
    var lineNumber = 0,
        found = 0,
        e = new EventEmitter(),
        regExp = new RegExp(reg);
    stream
        .pipe(split())
        .on('data', function (line) {
            lineNumber += 1
            var foundItems = regExp.exec(line);
            if (foundItems && foundItems.length > 0 && foundItems[0] !== '') {
                var item = foundItems[0];//Only use the first found
                e.emit('found', item, lineNumber);
                found += 1;
            }
            ;

        })
        .on('end', function () {
            e.emit('end', found);
        })
        .on('error', function (error) {
            e.emit('error', error);
        })
    return e;
};
var fs = require('fs');
var STATE_KEY = "ctagsSupport";
var navigationHistory = [];    

// this method is called when your extension is activated
// your extension is activated the very first time the command is executed
export function activate(context: vscode.ExtensionContext) {

    //restore previous history   
    restoreWorkspaceState(context, STATE_KEY, (val) => {
        try {
            let savedState = JSON.parse(val);
            if (savedState.navigationHistory) {
                navigationHistory = JSON.parse(val).navigationHistory;
            }
        } catch (e) {
            console.log(e);
        }
    });
    // Use the console to output diagnostic information (console.log) and errors (console.error)
    // This line of code will only be executed once when your extension is activated
    console.log('Congratulations, your extension "ctags-support" is now active!');

    // The commandId parameter must match the command field in package.json
    let disposableFindTags = vscode.commands.registerCommand('extension.searchCTags', () => {
        let editor = getEditor();
        let workspaceFolder = getWorkspaceFolder(editor);
        if (!workspaceFolder) {
            vscode.window.showErrorMessage('Ctags Support: No workspace folder is open. Open the folder containing your tags file first.');
            return;
        }
        let configuredFilename = vscode.workspace.getConfiguration('ctagsSupport', editor ? editor.document.uri : workspaceFolder.uri).get<string>('ctagsFilename', '.tags');
        let tagFilePath = resolveTagsFilePath(configuredFilename, workspaceFolder.uri.fsPath);
        console.log("Read tags file from:" + tagFilePath);
        let tags: Array<Tags>;
        try {
            tags = loadTags(tagFilePath, workspaceFolder.uri.fsPath);
        } catch (e) {
            vscode.window.showErrorMessage('Ctags Support: Cannot read tags file "' + tagFilePath + '". Check "ctagsSupport.ctagsFilename" or generate it with "ctags -R -f ' + configuredFilename + '".');
            return;
        }
        searchTags(context, tags);
    });

    let disposableShowNavigationHistory = vscode.commands.registerCommand('extension.showNavigationHistory', () => {

        vscode.window.showQuickPick(navigationHistory).then(val => {
            navigateToDefinition(val.filePath, val.pattern);
        });

    });

    let disposableClearAllNavigationHistory = vscode.commands.registerCommand('extension.clearAllNavigationHistory', () => {

        navigationHistory = [];

    });

    let disposableClearOneNavigationHistory = vscode.commands.registerCommand('extension.clearOneNavigationHistory', () => {

        vscode.window.showQuickPick(navigationHistory).then(val => {
            navigationHistory = navigationHistory.filter((h: any) => {

                return h.filePath !== val.filePath && h.pattern !== val.pattern;

            });
        });

    });

    context.subscriptions.push(disposableFindTags);
    context.subscriptions.push(disposableShowNavigationHistory);
    context.subscriptions.push(disposableClearAllNavigationHistory);
    context.subscriptions.push(disposableClearOneNavigationHistory);
}

function searchTags(context: vscode.ExtensionContext, tags: Array<Tags>) {
    let editor = getEditor();
    let query = getSelectedText(editor);

    let displayFiles = tags.filter((tag, index) => {
        return tag.label === query;
    });

    //Case 1. Only one tag found  
    if (displayFiles.length === 1) {
        recordHistory(displayFiles[0]);
        saveWorkspaceState(context, STATE_KEY, {navigationHistory: navigationHistory});
        navigateToDefinition(displayFiles[0].filePath, displayFiles[0].pattern);
        //Case 2. Many tags found
    } else if (displayFiles.length > 0) {
        vscode.window.showQuickPick(displayFiles, {matchOnDescription: true, matchOnDetail: true}).then(val => {
                recordHistory(val);
                saveWorkspaceState(context, STATE_KEY, {navigationHistory: navigationHistory});
                navigateToDefinition(val.filePath, val.pattern);
            }
        );
        //Case 3. No tags found
    } else {
        vscode.window.showInformationMessage('No related tags are found for the "' + query + '"');
    }

}

function recordHistory(visistedFile: any) {
    let isRecorded = false;
    if (navigationHistory.length < 20) {
        navigationHistory.map(val => {
            //if the filePath was already in the Histroy, we will ignore it.
            if (val.filePath === visistedFile.filePath && val.pattern === visistedFile.pattern) {
                isRecorded = true;
            }
        });
        if (!isRecorded) {
            navigationHistory.push(visistedFile);
        }
    } else {
        navigationHistory.splice(1);
        navigationHistory.push(visistedFile);
    }

    //save to the session
    let savedState = {
        navigationHistory: navigationHistory
    }

}

function navigateToDefinition(filePath: string, pattern: string) {
    vscode.workspace.openTextDocument(filePath).then(d => {
        vscode.window.showTextDocument(d).then(textEditor => {
            fileGrep(fs.createReadStream(d.fileName), pattern)
                .on('found', function (term, lineNumber) {
                    goTolLine(lineNumber);
                });
        });
    }, err => {
        let detail = err && err.message ? ' (' + err.message + ')' : '';
        vscode.window.showErrorMessage('Ctags Support: Cannot open "' + filePath + '"' + detail);
    });
}

function getEditor(): vscode.TextEditor {
    let editor = vscode.window.activeTextEditor;
    if (!editor) {
        return;
    }
    return editor;
}

function getWorkspaceFolder(editor: vscode.TextEditor): vscode.WorkspaceFolder {
    let folders = vscode.workspace.workspaceFolders;
    if (!folders || folders.length === 0) {
        return undefined;
    }
    if (editor) {
        let folder = vscode.workspace.getWorkspaceFolder(editor.document.uri);
        if (folder) {
            return folder;
        }
    }
    return folders[0];
}

function getSelectedText(editor: vscode.TextEditor) {
    let selection = editor.selection;
    let text = editor.document.getText(selection).trim();
    if (!text) {
        let range = editor.document.getWordRangeAtPosition(selection.active);
        text = editor.document.getText(range);
    }
    return text;
}

function goTolLine(line: number) {
    line = line === 0 ? line : line - 1;
    let newSelection = new vscode.Selection(line, 0, line, 0);
    vscode.window.activeTextEditor.selection = newSelection;
    vscode.window.activeTextEditor.revealRange(newSelection, vscode.TextEditorRevealType.InCenter);
}

function saveWorkspaceState(context: vscode.ExtensionContext, key: string, value: any): void {
    context.workspaceState.update(key, JSON.stringify(value));
}

function restoreWorkspaceState(context: vscode.ExtensionContext, key: string, callback: Function): void {
    callback(context.workspaceState.get(key, ''));
}

// this method is called when your extension is deactivated
export function deactivate() {
}
