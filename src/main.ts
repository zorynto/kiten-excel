import { browserStore } from "./storage.ts";
import { makeIO, readSelection } from "./excel-io.ts";
import { defaultMakeClient, initPane } from "./pane.ts";

Office.onReady((info: { host: unknown }) => {
  if (info.host !== Office.HostType.Excel) return;
  initPane({
    doc: document,
    store: browserStore(),
    readSelection,
    makeIO,
    makeClient: defaultMakeClient,
    onSelectionChange: (cb) => { Office.context.document.addHandlerAsync(Office.EventType.DocumentSelectionChanged, cb); },
  });
});
