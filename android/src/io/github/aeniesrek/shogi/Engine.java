package io.github.aeniesrek.shogi;

import android.content.Context;
import android.util.Log;
import android.webkit.JavascriptInterface;
import java.io.BufferedReader;
import java.io.File;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * やねうら王の実行ファイルを子プロセスとして起動し、USI の入出力を中継する。
 * Android 10 以降はアプリのデータ領域のファイルを実行できないため、lib*.so の名前で同梱し、nativeLibraryDir から起動する。
 */
final class Engine {
  interface LineListener {
    void onLine(String line);
  }

  private static final String TAG = "ShogiEngine";

  private final File binary;
  private final File workDir;
  private final LineListener listener;
  private final Runnable onUnexpectedExit;
  private Process process;

  Engine(Context context, LineListener listener, Runnable onUnexpectedExit) {
    this.binary = new File(context.getApplicationInfo().nativeLibraryDir, "libyaneuraou.so");
    this.workDir = context.getFilesDir();
    this.listener = listener;
    this.onUnexpectedExit = onUnexpectedExit;
  }

  /** エンジンを起動する。起動済みなら（画面の読み込み直し）、終了させてから起動し直す。 */
  @JavascriptInterface
  public synchronized boolean start() {
    stop();
    try {
      process = new ProcessBuilder(binary.getPath()).directory(workDir).redirectErrorStream(true).start();
    } catch (IOException e) {
      Log.e(TAG, "起動できません: " + binary, e);
      return false;
    }
    Process started = process;
    Thread reader = new Thread(() -> read(started), "engine-reader");
    reader.setDaemon(true);
    reader.start();
    return true;
  }

  @JavascriptInterface
  public synchronized void send(String command) {
    if (process == null) return;
    try {
      OutputStream out = process.getOutputStream();
      out.write((command + "\n").getBytes(StandardCharsets.UTF_8));
      out.flush();
    } catch (IOException e) {
      Log.e(TAG, "送信できません: " + command, e); // 終了の検出は read が行う
    }
  }

  synchronized void stop() {
    if (process == null) return;
    Process p = process;
    process = null; // 先に外して、read が想定外の終了と区別できるようにする
    p.destroy();
  }

  private void read(Process p) {
    try (BufferedReader in = new BufferedReader(new InputStreamReader(p.getInputStream(), StandardCharsets.UTF_8))) {
      for (String line; (line = in.readLine()) != null; ) if (isCurrent(p)) listener.onLine(line);
    } catch (IOException e) {
      Log.w(TAG, "読み取りを終了します: " + e.getMessage());
    }
    if (isCurrent(p)) {
      Log.e(TAG, "エンジンが想定外に終了しました");
      onUnexpectedExit.run();
    }
  }

  private synchronized boolean isCurrent(Process p) {
    return process == p;
  }
}
