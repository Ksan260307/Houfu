package io.github.ksan260307.houfu;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

/**
 * 画面は assets/www の HTML。ここは WebView を1枚置き、保存・コピー・共有・ファイル・PC との同期の橋渡しだけをする。
 * 画面は外を読みに行けない（assets 以外の読み込みは全部断る）。通信するのは Pc.java だけで、相手はつないだ PC だけ。
 */
public class MainActivity extends Activity {
  static final String HOST = "appassets.androidplatform.net";
  static final String HOME = "https://" + HOST + "/index.html";
  static final String CLAUDE = "com.anthropic.claude";
  static final int EXPORT = 1, IMPORT = 2, MAX_TEXT = 200000, MAX_FILE = 8 * 1024 * 1024;
  static final String[] FILES = {"index.html", "style.css", "core.js", "local.js", "parts.js", "merge.js", "sync.js", "app.js"};

  private WebView web;
  private boolean ready, mainBad;
  private String exportText;
  private final List<String[]> queue = new ArrayList<String[]>();
  private final Handler ui = new Handler(Looper.getMainLooper());
  private final Object fileLock = new Object();
  private final ExecutorService line = Executors.newSingleThreadExecutor();

  @Override protected void onCreate(Bundle state) {
    super.onCreate(state);
    boolean dark = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    if (!dark) getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | 0x10);  // 0x10 = 下のボタンも濃い色に（API 26）
    web = new WebView(this);
    web.setBackgroundColor(dark ? 0xFF17161A : 0xFFF7F4EE);
    web.setVerticalScrollBarEnabled(false);
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(false);
    s.setGeolocationEnabled(false);
    web.setWebViewClient(new Client());
    web.addJavascriptInterface(new Bridge(), "Native");
    setContentView(web);
    web.loadUrl(HOME);
    if (state == null) take(getIntent());
  }

  @Override protected void onNewIntent(Intent i) {
    super.onNewIntent(i);
    take(i);
  }

  /** ほかのアプリから「共有」で届いた文や、PC の「抱負」のページの「アプリを開いてつなぐ」を画面へ渡す */
  private void take(Intent i) {
    if (i == null || (i.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
    if (Intent.ACTION_VIEW.equals(i.getAction())) {
      Uri u = i.getData();
      setIntent(new Intent(this, MainActivity.class));
      if (u != null && "houfu".equals(u.getScheme()) && u.isHierarchical()) tell("pair", wanted(u.getQueryParameter("k"), u.getQueryParameter("at")));
      return;
    }
    if (!Intent.ACTION_SEND.equals(i.getAction())) return;
    CharSequence t = null;
    try { t = i.getCharSequenceExtra(Intent.EXTRA_TEXT); } catch (RuntimeException e) { /* 読めない形は無視する */ }
    setIntent(new Intent(this, MainActivity.class));
    if (t != null) tell("shared", cut(t)); else tell("toast", "文字が入っていない共有でした");
  }

  @Override protected void onResume() { super.onResume(); web.onResume(); tell("resume", ""); }
  @Override protected void onPause() { web.onPause(); super.onPause(); }
  @Override protected void onDestroy() { line.shutdownNow(); ui.removeCallbacksAndMessages(null); if (web != null) { web.removeJavascriptInterface("Native"); web.destroy(); } super.onDestroy(); }

  // クリップボードは、画面が手前に来てからでないと読めない（Android 10 以降）
  @Override public void onWindowFocusChanged(boolean has) {
    super.onWindowFocusChanged(has);
    if (has) ui.postDelayed(new Runnable() { public void run() { autoPaste(); } }, 250);
  }

  @Override public void onBackPressed() {
    if (!ready) { finish(); return; }
    web.evaluateJavascript("App.back()", new ValueCallback<String>() {
      public void onReceiveValue(String v) { if (!"true".equals(v)) moveTaskToBack(true); }
    });
  }

  /** 画面の App.native(ev, text) を呼ぶ。まだ開き終わっていなければためておく */
  private void tell(final String ev, final String text) {
    ui.post(new Runnable() { public void run() {
      if (!ready) { queue.add(new String[]{ev, text}); return; }
      web.evaluateJavascript("App.native(" + quote(ev) + "," + quote(text) + ")", null);
    } });
  }
  static String quote(String s) { return JSONObject.quote(s).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029"); }
  static String cut(CharSequence s) { return s.length() > MAX_TEXT ? s.subSequence(0, MAX_TEXT).toString() : s.toString(); }

  // ───────── PC との同期 ─────────
  private SharedPreferences pc() { return getSharedPreferences("pc", MODE_PRIVATE); }
  private static List<String> places(String s) {
    List<String> r = new ArrayList<String>();
    for (String p : (s == null ? "" : s).split(",")) { String c = Pc.clean(p); if (c.length() > 0 && !r.contains(c) && r.size() < 6) r.add(c); }
    return r;
  }
  private static String join(List<String> list) { StringBuilder s = new StringBuilder(); for (String p : list) s.append(s.length() > 0 ? "," : "").append(p); return s.toString(); }
  /** つなぐ相手として使える形なら、画面でたずねるための文にする。だれでもこのリンクを作れるので、すぐにはつながない */
  private static String wanted(String k, String at) {
    List<String> p = places(at);
    if (k == null || !k.matches("[\\w-]{20,64}") || p.isEmpty()) return "";
    try { return new JSONObject().put("k", k).put("at", join(p)).toString(); } catch (org.json.JSONException e) { return ""; }
  }
  /** 通じた番地と、PC が教えてくれた今の番地を、次から先にためす */
  private void remember(String key, String place, String now) {
    if (!key.equals(pc().getString("k", ""))) return;                  // 待っている間に、つなぐのをやめた
    pc().edit().putString("at", join(places(place + "," + now + "," + pc().getString("at", "")))).apply();
  }

  // ───────── クリップボード ─────────
  private ClipboardManager clip() { return (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE); }
  private SharedPreferences prefs() { return getSharedPreferences("claude", MODE_PRIVATE); }

  /** いつコピーされたか。中身は読まないので「貼り付けました」の表示も出ない */
  private long copiedAt() {
    try {
      ClipDescription d = clip().getPrimaryClipDescription();
      if (d == null || !(d.hasMimeType("text/*"))) return 0;
      Object t = ClipDescription.class.getMethod("getTimestamp").invoke(d);  // API 26
      return t instanceof Long ? (Long) t : 0;
    } catch (Exception e) { return 0; }
  }
  private String clipText() {
    try {
      ClipData c = clip().getPrimaryClip();
      if (c == null || c.getItemCount() == 0) return "";
      CharSequence t = c.getItemAt(0).getText();
      return t == null ? "" : cut(t);
    } catch (RuntimeException e) { return ""; }
  }
  private boolean putClip(String s) {
    try { clip().setPrimaryClip(ClipData.newPlainText("抱負", s)); } catch (RuntimeException e) { return false; }
    prefs().edit().putLong("seen", copiedAt()).apply();                       // 自分でコピーした文は、返事として読まない
    return true;
  }
  /** Claude の返事を待っている間だけ、頼んだ後にコピーされた文を1回読む */
  private void autoPaste() {
    if (!hasWindowFocus()) return;
    SharedPreferences p = prefs();
    long since = p.getLong("since", 0), at;
    if (since == 0) return;
    at = copiedAt();
    if (at <= since || at == p.getLong("seen", 0)) return;
    p.edit().putLong("seen", at).apply();
    String t = clipText();
    if (t.length() > 0) tell("auto", t);
  }

  // ───────── ファイル（バックアップ） ─────────
  @Override protected void onActivityResult(int code, int result, Intent data) {
    super.onActivityResult(code, result, data);
    Uri u = result == RESULT_OK && data != null ? data.getData() : null;
    if (code == EXPORT) {
      String s = exportText; exportText = null;
      if (u == null) return;
      if (s == null) { tell("toast", "書き出せませんでした。もう一度お試しください"); return; }
      try {
        OutputStream o = getContentResolver().openOutputStream(u, "wt");
        if (o == null) throw new IOException();
        try { o.write(s.getBytes("UTF-8")); } finally { o.close(); }
        tell("toast", "バックアップを書き出しました");
      } catch (Exception e) { tell("toast", "書き出せませんでした"); }
    } else if (code == IMPORT && u != null) {
      try {
        InputStream in = getContentResolver().openInputStream(u);
        if (in == null) throw new IOException();
        try { tell("import", new String(read(in, MAX_FILE), "UTF-8")); } finally { in.close(); }
      } catch (Exception e) { tell("toast", "このファイルは読めませんでした"); }
    }
  }
  static byte[] read(InputStream in, int max) throws IOException {
    ByteArrayOutputStream o = new ByteArrayOutputStream();
    byte[] b = new byte[16384];
    for (int n; (n = in.read(b)) > 0; ) { o.write(b, 0, n); if (o.size() > max) throw new IOException("大きすぎます"); }
    return o.toByteArray();
  }
  static String readFile(File f) {
    try { FileInputStream in = new FileInputStream(f); try { return new String(read(in, MAX_FILE * 4), "UTF-8"); } finally { in.close(); } } catch (IOException e) { return ""; }
  }

  private <T> T onUi(Callable<T> c, T fail) {
    FutureTask<T> f = new FutureTask<T>(c);
    runOnUiThread(f);
    try { return f.get(4, TimeUnit.SECONDS); } catch (Exception e) { return fail; }
  }
  private boolean open(Intent i) { try { startActivity(i); return true; } catch (ActivityNotFoundException e) { return false; } catch (SecurityException e) { return false; } }

  // ───────── 画面から呼ぶ道具（window.Native） ─────────
  class Bridge {
    private File main() { return new File(getFilesDir(), "houfu.json"); }
    private File bak() { return new File(getFilesDir(), "houfu.bak.json"); }

    @JavascriptInterface public String load() { synchronized (fileLock) { return main().exists() ? readFile(main()) : bak().exists() ? readFile(bak()) : ""; } }

    /** 今の保存が壊れていた時に呼ばれる。壊れた分は別名で残し、次の保存で1つ前の控えを上書きしない */
    @JavascriptInterface public String loadBak() {
      synchronized (fileLock) {
        mainBad = true;
        return bak().exists() ? readFile(bak()) : "";
      }
    }

    /** 途中で電源が切れても前の分が残るように、別のファイルに書き終えてから入れ替える */
    @JavascriptInterface public boolean save(String s) {
      if (s == null || s.length() == 0) return false;
      synchronized (fileLock) {
        File tmp = new File(getFilesDir(), "houfu.tmp");
        try {
          FileOutputStream o = new FileOutputStream(tmp);
          try { o.write(s.getBytes("UTF-8")); o.getFD().sync(); } finally { o.close(); }
        } catch (IOException e) { tmp.delete(); return false; }
        if (main().exists()) main().renameTo(mainBad ? new File(getFilesDir(), "houfu.broken.json") : bak());
        mainBad = false;
        return tmp.renameTo(main());
      }
    }

    @JavascriptInterface public String claude(final String text) {
      return onUi(new Callable<String>() { public String call() {
        boolean copied = putClip(text);
        Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain").setPackage(CLAUDE).putExtra(Intent.EXTRA_TEXT, text).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        if (getPackageManager().resolveActivity(send, 0) != null && open(send)) return "ok";
        Intent top = getPackageManager().getLaunchIntentForPackage(CLAUDE);
        if (copied && top != null && open(top)) return "copied";
        return "none";
      } }, "none");
    }
    @JavascriptInterface public void share(final String text) {
      ui.post(new Runnable() { public void run() {
        if (!open(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), "頼む文を送る"))) tell("toast", "送れるアプリが見つかりません");
      } });
    }
    @JavascriptInterface public void copy(final String text) { ui.post(new Runnable() { public void run() { if (!putClip(text)) tell("toast", "コピーできませんでした"); } }); }
    @JavascriptInterface public void paste() { ui.post(new Runnable() { public void run() { tell("paste", clipText()); } }); }

    /** 0 = 返事を待っていない、1 = 今から待つ、2 = 前から待っている続き */
    @JavascriptInterface public void await(int mode) {
      if (mode == 0) prefs().edit().putLong("since", 0).apply();
      else if (mode == 1) prefs().edit().putLong("since", System.currentTimeMillis()).apply();
    }
    @JavascriptInterface public void keepOn(final boolean on) {
      ui.post(new Runnable() { public void run() {
        if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
      } });
    }
    @JavascriptInterface public void exportFile(final String name, final String text) {
      ui.post(new Runnable() { public void run() {
        exportText = text;
        start(new Intent(Intent.ACTION_CREATE_DOCUMENT).setType("application/json").putExtra(Intent.EXTRA_TITLE, name), EXPORT);
      } });
    }
    @JavascriptInterface public void importFile() { ui.post(new Runnable() { public void run() { start(new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*"), IMPORT); } }); }
    private void start(Intent i, int code) {
      try { startActivityForResult(i.addCategory(Intent.CATEGORY_OPENABLE), code); } catch (ActivityNotFoundException e) { tell("toast", "ファイルを選ぶ画面を開けませんでした"); }
    }
    @JavascriptInterface public boolean paired() { return pc().getString("k", "").length() > 0; }
    /** 画面で「つなぐ」を押した時。前とは別の相手なら true。k が空なら、つなぐのをやめる */
    @JavascriptInterface public boolean pair(String k, String at) {
      if (k.length() == 0) { pc().edit().clear().apply(); return true; }
      if (wanted(k, at).length() == 0) return false;
      boolean other = !k.equals(pc().getString("k", ""));
      pc().edit().putString("k", k).putString("at", join(places(other ? at : at + "," + pc().getString("at", "")))).apply();
      return other;
    }
    /** PC に頼み、返事を App.native('answer', …) で返す */
    @JavascriptInterface public void ask(final String id, final String body) {
      final String key = pc().getString("k", "");
      line.execute(new Runnable() { public void run() {
        JSONObject r = new JSONObject();
        try {
          r.put("id", id);
          try {
            Pc.Reply a = Pc.ask(places(pc().getString("at", "")), key, body);
            remember(key, a.place, new JSONObject(a.text).optString("at"));
            r.put("status", a.status).put("text", a.text);
          } catch (Pc.Trouble e) { r.put("kind", e.kind); }
        } catch (org.json.JSONException e) { try { r.put("kind", "away"); } catch (org.json.JSONException never) { return; } }
        tell("answer", r.toString());
      } });
    }
    @JavascriptInterface public String version() { try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (Exception e) { return ""; } }
  }

  // ───────── assets だけを見せる ─────────
  class Client extends WebViewClient {
    /* API 24 で増えた形。手元の部品集（API 23）にないので @Override は付けない */
    public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return true; }
    @SuppressWarnings("deprecation") @Override public boolean shouldOverrideUrlLoading(WebView v, String u) { return true; }

    @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
      Uri u = r.getUrl();
      if ("https".equals(u.getScheme()) && HOST.equals(u.getHost()) && u.getPath() != null) {
        for (String f : FILES) {
          if (!u.getPath().equals("/" + f)) continue;
          String type = f.endsWith(".js") ? "text/javascript" : f.endsWith(".css") ? "text/css" : "text/html";
          try { return new WebResourceResponse(type, "UTF-8", getAssets().open("www/" + f)); } catch (IOException e) { break; }
        }
      }
      WebResourceResponse no = new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
      no.setStatusCodeAndReasonPhrase(403, "Blocked");
      return no;
    }

    @Override public void onPageFinished(WebView v, String url) {
      if (ready || !HOME.equals(url)) return;
      ready = true;
      List<String[]> q = new ArrayList<String[]>(queue);
      queue.clear();
      for (String[] m : q) tell(m[0], m[1]);
      autoPaste();
    }
  }
}
