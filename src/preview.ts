import * as vscode from "vscode";
import * as path from "path";
import * as fs from "fs";
import validateColor from "validate-color";

import { imagePreviewProviderViewType } from "./const";

class ImagePreviewDocument
  extends vscode.Disposable
  implements vscode.CustomDocument
{
  readonly uri: vscode.Uri;

  static async create(uri: vscode.Uri) {
    return new ImagePreviewDocument(uri);
  }

  private constructor(uri: vscode.Uri) {
    super(() => {});
    this.uri = uri;
  }

  dispose() {
    super.dispose();
  }
}

export default class ImagePreviewProvider
  implements vscode.CustomReadonlyEditorProvider<ImagePreviewDocument>
{
  private static viewType = imagePreviewProviderViewType;

  public static register(context: vscode.ExtensionContext): vscode.Disposable {
    return vscode.window.registerCustomEditorProvider(
      ImagePreviewProvider.viewType,
      new ImagePreviewProvider(context),
      {
        supportsMultipleEditorsPerDocument: false,
        webviewOptions: {
          retainContextWhenHidden: true,
        },
      }
    );
  }

  constructor(private readonly context: vscode.ExtensionContext) {}

  async openCustomDocument(
    uri: vscode.Uri,
    _openContext: {},
    _token: vscode.CancellationToken
  ): Promise<ImagePreviewDocument> {
    return ImagePreviewDocument.create(uri);
  }

  private createWebview(
    imagePreviewDocument: ImagePreviewDocument,
    webviewPanel: vscode.WebviewPanel
  ) {
    // Load the webview html
    const webviewHtmlPath = path.join(
      this.context.extensionPath,
      "src",
      "webview",
      "webview.html"
    );
    let webviewHtmlData = fs.readFileSync(webviewHtmlPath, "utf8");

    // Link the stylesheet and script paths
    const webviewMediaPath = vscode.Uri.file(
      path.join(this.context.extensionPath, "src", "webview")
    );
    const webviewMediaUri = webviewPanel.webview.asWebviewUri(webviewMediaPath);
    webviewHtmlData = webviewHtmlData.replace(
      /{{webview}}/g,
      webviewMediaUri.toString()
    );

    // Set the webview html
    webviewPanel.webview.html = webviewHtmlData;

    // Register webview request handler
    webviewPanel.webview.onDidReceiveMessage((message) => {
      switch (message.type) {
        case "image-fetch":
          this.updateWebview(imagePreviewDocument, webviewPanel);
          break;
        case "extension-settings-fetch": {
          const config = vscode.workspace.getConfiguration(
            imagePreviewProviderViewType
          );

          let backgroundColor =
            config.get<string>("panelBackgroundColor") ?? "#FF00FF";
          backgroundColor = validateColor(backgroundColor)
            ? backgroundColor
            : config.inspect<string>("panelBackgroundColor")?.defaultValue ??
              "#FF00FF";

          let buttonColor =
            config.get<string>("panelButtonColor") ?? "#FF00FF";
          buttonColor = validateColor(buttonColor)
            ? buttonColor
            : config.inspect<string>("panelButtonColor")?.defaultValue ??
              "#FF00FF";

          webviewPanel.webview.postMessage({
            type: "extension-settings-push",
            payload: {
              settings: {
                backgroundColor,
                buttonColor,
                defaultScale: Number(config.get("defaultPreviewScale")),
                autoScalingMode: Boolean(config.get("autoScalingMode")),
                uiPosition: String(config.get("uiPosition")),
                hideInfoPanel: Boolean(config.get("hidePanel")),
              },
            },
          });
          break;
        }
      }
    });
  }

  private updateWebview(
    imagePreviewDocument: ImagePreviewDocument,
    webviewPanel: vscode.WebviewPanel
  ) {
    const fileWebviewUri = webviewPanel.webview
      .asWebviewUri(imagePreviewDocument.uri)
      .toString();

    webviewPanel.webview.postMessage({
      type: "image-uri-push",
      payload: {
        uri: fileWebviewUri,
        saveFilename: `${path.basename(
          webviewPanel.title,
          path.extname(webviewPanel.title)
        )}.png`,
      },
    });
  }

  async resolveCustomEditor(
    document: ImagePreviewDocument,
    webviewPanel: vscode.WebviewPanel,
    _token: vscode.CancellationToken
  ): Promise<void> {
    // Allow webview to fetch both its own assets and the opened image file directly
    webviewPanel.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.file(path.join(this.context.extensionPath, "src", "webview")),
        vscode.Uri.file(path.dirname(document.uri.fsPath)),
      ],
    };

    this.createWebview(document, webviewPanel);

    const watcherAction = async (e: vscode.Uri) => {
      const docUriPath = document.uri.path.replace(/(\/[A-Z]:\/)/, (match) =>
        match.toLowerCase()
      );
      if (docUriPath === e.path) {
        this.updateWebview(document, webviewPanel);
      }
    };

    const absolutePath = document.uri.path;
    const fileName = path.parse(absolutePath).base;
    const dirName = path.parse(absolutePath).dir;
    const fileUri = vscode.Uri.file(dirName);

    const globalWatcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(fileUri, fileName)
    );
    const globalChangeFileSubscription =
      globalWatcher.onDidChange(watcherAction);

    webviewPanel.onDidDispose(() => {
      globalChangeFileSubscription.dispose();
    });
  }
}
