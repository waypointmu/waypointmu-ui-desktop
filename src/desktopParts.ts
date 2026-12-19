// What only the large-screen app draws. See parts.ts.
import { LazyCodeEditor } from './components/codeeditor';
import { DesktopHeader } from './components/chrome/DesktopHeader';
import { EditorPane } from './components/input/EditorPane';
import { MenuBar } from './components/menu/MenuBar';
import { WindowControls } from './components/window/WindowControls';
import { DevToolsRow } from './devtools/DevToolsRow';
import { MudletFrame, MudletOverlay, isMudletWindow, useMudletInsetStyle } from './mudlet/MudletLayer';
import { registerParts } from '@common/parts';
import { RemoteControl } from './remote/RemoteControl';
import { WidgetSpace } from './widgets/WidgetSpace';
import { FileManagerScreen } from './files/FileManagerScreen';
import { filesEnabled } from './files/filesFlag';

registerParts({
  DesktopHeader,
  MenuBar,
  WindowControls,
  RemoteControl,
  DevToolsRow,
  WidgetSpace,
  MudletFrame,
  MudletOverlay,
  useMudletInsetStyle,
  isMudletWindow,
  EditorPane,
  CodeEditor: LazyCodeEditor,
  FileManager: FileManagerScreen,
  filesEnabled,
});
