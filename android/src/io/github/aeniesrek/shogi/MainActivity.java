package io.github.aeniesrek.shogi;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Collections;
import org.json.JSONObject;

/**
 * 画面（app/static）を WebView で表示し、おすすめの計算にはネイティブのやねうら王を使う。
 * WebView は SharedArrayBuffer に対応せず WebAssembly 版が動かないため、USI の入出力を JavaScript に中継する。
 */
public final class MainActivity extends Activity {
  /** 同梱ファイルを配信する仮想のホスト名。HTTPS のオリジンにして localStorage と Web Worker を使えるようにする。 */
  private static final String HOST = "appassets.androidplatform.net";

  private static final String START_URL = "https://" + HOST + "/index.html";
  private static final int MAX_ENGINE_RESTARTS = 3;

  private WebView web;
  private Engine engine;
  private int engineRestarts;

  @Override
  protected void onCreate(Bundle state) {
    super.onCreate(state);
    if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);

    engine = new Engine(this, this::onEngineLine, this::onEngineExit);
    web = new WebView(this);
    web.setBackgroundColor(getResources().getColor(R.color.table, null));
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setTextZoom(100); // 端末の文字サイズ設定で盤の配置が崩れないようにする
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(false);
    web.setWebChromeClient(new WebChromeClient());
    web.setWebViewClient(new LocalFiles());
    web.addJavascriptInterface(engine, "ShogiNative"); // 表示するのは同梱ファイルだけ（外部のリンクはブラウザで開く）
    setContentView(web);
    web.loadUrl(START_URL);
  }

  private void onEngineLine(String line) {
    runOnUiThread(() -> {
      if (web != null) web.evaluateJavascript("window.__engineLine&&__engineLine(" + JSONObject.quote(line) + ")", null);
    });
  }

  /** 想定外に終了したら読み込み直す。対局は localStorage から再開し、エンジンも起動し直される。 */
  private void onEngineExit() {
    runOnUiThread(() -> {
      if (web != null && engineRestarts++ < MAX_ENGINE_RESTARTS) web.reload();
    });
  }

  @Override
  protected void onPause() {
    web.onPause();
    super.onPause();
  }

  @Override
  protected void onResume() {
    super.onResume();
    web.onResume();
  }

  @Override
  public void onBackPressed() {
    if (web.canGoBack()) web.goBack();
    else super.onBackPressed();
  }

  @Override
  protected void onDestroy() {
    engine.stop();
    web.destroy();
    web = null;
    super.onDestroy();
  }

  private final class LocalFiles extends WebViewClient {
    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
      Uri url = request.getUrl();
      if (!HOST.equals(url.getHost())) return null;
      String path = url.getPath();
      if (path == null || path.equals("/")) path = "/index.html";
      try {
        return new WebResourceResponse(mimeType(path), "utf-8", getAssets().open("www" + path));
      } catch (IOException e) {
        return new WebResourceResponse(
            "text/plain", "utf-8", 404, "Not Found", Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
      }
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
      if (HOST.equals(request.getUrl().getHost())) return false;
      try {
        startActivity(new Intent(Intent.ACTION_VIEW, request.getUrl()));
      } catch (ActivityNotFoundException e) {
        // ブラウザがない端末では何もしない
      }
      return true;
    }

    private String mimeType(String path) {
      if (path.endsWith(".html")) return "text/html";
      if (path.endsWith(".js")) return "text/javascript";
      if (path.endsWith(".css")) return "text/css";
      if (path.endsWith(".svg")) return "image/svg+xml";
      return "text/plain";
    }
  }
}
