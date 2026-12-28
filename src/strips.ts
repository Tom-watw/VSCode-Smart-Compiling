import * as v from 'vscode';

// Whole-line borders are painted behind the text. Unlike a "before" attachment,
// they never change the horizontal position of the text or the caret.
function strip(borderColor: string, width: number) {
    return v.window.createTextEditorDecorationType({
        isWholeLine: true,
        borderStyle: 'solid',
        borderWidth: '0 0 0 ' + width + 'px',
        borderColor
    });
}

export function diagnosticStrips(ctx: v.ExtensionContext, problems: v.DiagnosticCollection) {
    const error = strip('#FF0000', 4), narrowError = strip('#FF0000', 2);
    const warning = strip('#667309', 4), narrowWarning = strip('#667309', 2);
    const types = [error, narrowError, warning, narrowWarning];

    function render(editor: v.TextEditor) {
        const doc = editor.document;
        const enabled = doc.uri.scheme === 'file' &&
            v.workspace.getConfiguration('smartCompiling', doc.uri).get('showDiagnosticIcons', true);
        const levels = new Map<number, v.DiagnosticSeverity>();
        for (const d of enabled ? problems.get(doc.uri) ?? [] : []) {
            const line = d.range.start.line;
            if (line >= doc.lineCount) continue;
            if (d.severity === v.DiagnosticSeverity.Error ||
                (d.severity === v.DiagnosticSeverity.Warning && !levels.has(line))) {
                levels.set(line, d.severity);
            }
        }

        // Only diagnostic lines need a decoration, even in very large files.
        const ranges = new Map(types.map(type => [type, [] as v.Range[]]));
        for (const [line, severity] of levels) {
            const text = doc.lineAt(line).text;
            const narrow = text.length > 0 && !/^\s/.test(text);
            const type = severity === v.DiagnosticSeverity.Error
                ? (narrow ? narrowError : error)
                : (narrow ? narrowWarning : warning);
            ranges.get(type)!.push(new v.Range(line, 0, line, 0));
        }
        for (const [type, list] of ranges) editor.setDecorations(type, list);
    }

    function refresh() {
        for (const editor of v.window.visibleTextEditors) render(editor);
    }
    ctx.subscriptions.push(...types,
        v.window.onDidChangeVisibleTextEditors(refresh),
        v.workspace.onDidChangeConfiguration(e => {
            if (e.affectsConfiguration('smartCompiling.showDiagnosticIcons')) refresh();
        }),
        v.workspace.onDidChangeTextDocument(e => {
            if (!problems.has(e.document.uri)) return;
            if (!e.contentChanges.some(c => c.range.start.character === 0 ||
                !c.range.isSingleLine || /[\r\n]/.test(c.text))) return;
            for (const editor of v.window.visibleTextEditors) {
                if (editor.document === e.document) render(editor);
            }
        })
    );
    refresh();
    return refresh;
}
