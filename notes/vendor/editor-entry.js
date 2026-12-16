// What the Notes editor needs (../editor.js), built into editor.min.js: CodeMirror 6 with Markdown.
export { EditorView, Decoration, keymap, runScopeHandlers, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, dropCursor, rectangularSelection, crosshairCursor, highlightSpecialChars, placeholder } from '@codemirror/view';
export { EditorState, StateEffect, StateField } from '@codemirror/state';
export { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
export { syntaxHighlighting, HighlightStyle, indentOnInput, bracketMatching, foldGutter, foldKeymap } from '@codemirror/language';
export { search, searchKeymap, highlightSelectionMatches, searchPanelOpen, openSearchPanel, closeSearchPanel, SearchQuery, setSearchQuery, getSearchQuery, findPrevious } from '@codemirror/search';
export { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
export { tags } from '@lezer/highlight';
export { markdown, markdownLanguage } from '@codemirror/lang-markdown';
