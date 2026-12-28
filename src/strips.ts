import * as v from 'vscode';

// VS Code has no public lane between folding controls and text. Monaco's margin
// is a paint containment block ending at contentLeft. Its right edge follows
// layout changes and vertical scroll, independently of horizontal text scroll.
// VS Code currently emits gutterIconSize in the glyph's own CSS rule. Keep these
// static declarations scoped to that glyph only. Never interpolate settings.
const gutterStyle = [
    '4px 100%',
    'position:fixed !important',
    'left:auto !important',
    'right:0',
    'width:4px !important',
    'pointer-events:none'
].join(';');

export function diagnosticStrips(ctx: v.ExtensionContext, problems: v.DiagnosticCollection) {
    const strip = (name: 'error' | 'warning') => v.window.createTextEditorDecorationType({
        isWholeLine: true,
        gutterIconPath: v.Uri.joinPath(ctx.extensionUri, 'icons', name + '-strip.svg'),
        gutterIconSize: gutterStyle
    });
    const error = strip('error');
    const warning = strip('warning');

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

        const errors: v.Range[] = [], warnings: v.Range[] = [];
        for (const [line, severity] of levels) {
            const ranges = severity === v.DiagnosticSeverity.Error ? errors : warnings;
            ranges.push(new v.Range(line, 0, line, 0));
        }
        editor.setDecorations(error, errors);
        editor.setDecorations(warning, warnings);
    }

    function refresh() {
        for (const editor of v.window.visibleTextEditors) render(editor);
    }
    ctx.subscriptions.push(error, warning,
        v.window.onDidChangeVisibleTextEditors(refresh),
        v.workspace.onDidChangeConfiguration(e => {
            if (e.affectsConfiguration('smartCompiling.showDiagnosticIcons')) refresh();
        }),
        v.workspace.onDidChangeTextDocument(e => {
            if (!problems.has(e.document.uri)) return;
            if (!e.contentChanges.some(c => !c.range.isSingleLine || /[\r\n]/.test(c.text))) return;
            for (const editor of v.window.visibleTextEditors) {
                if (editor.document === e.document) render(editor);
            }
        })
    );
    refresh();
    return refresh;
}
