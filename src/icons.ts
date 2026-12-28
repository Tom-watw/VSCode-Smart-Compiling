import * as v from 'vscode';

export function diagnosticIcons(ctx: v.ExtensionContext, problems: v.DiagnosticCollection) {
    // Standard gutter decorations leave the right-hand breakpoint lane free.
    const icon = (name: string) => v.window.createTextEditorDecorationType({
        gutterIconPath: v.Uri.joinPath(ctx.extensionUri, 'icons', name + '.svg'),
        gutterIconSize: '90%',
        isWholeLine: true
    });
    const error = icon('error');
    const warning = icon('warning');

    function refresh() {
        for (const editor of v.window.visibleTextEditors) {
            const {uri, lineCount} = editor.document;
            const enabled = v.workspace.getConfiguration('smartCompiling', uri)
                .get('showDiagnosticIcons', true);
            const lines = new Map<number, v.DiagnosticSeverity>();
            for (const d of enabled ? problems.get(uri) ?? [] : []) {
                const line = d.range.start.line;
                if (line >= lineCount || lines.get(line) === v.DiagnosticSeverity.Error) continue;
                if (d.severity === v.DiagnosticSeverity.Error || d.severity === v.DiagnosticSeverity.Warning) {
                    lines.set(line, d.severity);
                }
            }
            const errors: v.Range[] = [], warnings: v.Range[] = [];
            for (const [line, severity] of lines) {
                const target = severity === v.DiagnosticSeverity.Error ? errors : warnings;
                target.push(new v.Range(line, 0, line, 0));
            }
            editor.setDecorations(error, errors);
            editor.setDecorations(warning, warnings);
        }
    }

    ctx.subscriptions.push(error, warning,
        v.window.onDidChangeVisibleTextEditors(refresh),
        v.workspace.onDidChangeConfiguration(e => {
            if (e.affectsConfiguration('smartCompiling.showDiagnosticIcons')) refresh();
        })
    );
    return refresh;
}
