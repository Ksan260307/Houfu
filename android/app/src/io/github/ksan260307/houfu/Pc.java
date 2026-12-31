package io.github.ksan260307.houfu;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.Proxy;
import java.net.URL;
import java.nio.charset.Charset;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * PC で動いている「抱負」（server/app.js）とのやりとり。
 * 合言葉は送らない。先に本物の PC かを確かめ、送るものにも、受け取るものにも、合言葉を持つ者にしか作れない印を付ける。
 */
final class Pc {
  static final Charset UTF8 = Charset.forName("UTF-8");
  private static final Pattern PLACE = Pattern.compile("(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3}):(\\d{2,5})");
  private static final int CONNECT = 2500, WAIT = 15000, MOST = 16 * 1024 * 1024;

  private Pc() { }

  /** kind は、away（つながらない）、stranger（合言葉が変わった）、old（PC の「抱負」が同期を知らない版） */
  static final class Trouble extends Exception {
    final String kind;
    Trouble(String kind) { super(kind); this.kind = kind; }
  }
  static final class Reply {
    final int status; final String text, proof; String place = "";
    Reply(int status, String text, String proof) { this.status = status; this.text = text; this.proof = proof; }
  }

  /** 家の中か Tailscale の番地だけを通す。ほかは空にする */
  static String clean(String place) {
    Matcher m = PLACE.matcher(place == null ? "" : place.trim());
    if (!m.matches()) return "";
    int[] n = new int[5];
    for (int i = 0; i < 5; i++) n[i] = Integer.parseInt(m.group(i + 1));
    boolean home = n[0] == 10 || n[0] == 172 && n[1] >= 16 && n[1] < 32 || n[0] == 192 && n[1] == 168, tail = n[0] == 100 && n[1] >= 64 && n[1] < 128;
    if (n[1] > 255 || n[2] > 255 || n[3] > 255 || n[4] > 65535 || !home && !tail) return "";
    return n[0] + "." + n[1] + "." + n[2] + "." + n[3] + ":" + n[4];
  }

  /** 知っている番地を順にたずね、本物の PC にだけ body を渡す */
  static Reply ask(List<String> places, String key, String body) throws Trouble {
    String kind = "away";
    for (String place : places) {
      try {
        String dice = dice();
        Reply hi = call("http://" + place + "/api/hello?ask=" + dice, "", null);
        if (hi.status == 404 && "none".equals(pick(hi.text, "code"))) { kind = "old"; continue; }
        String turn = pick(hi.text, "turn");
        if (hi.status != 200 || !"houfu".equals(pick(hi.text, "app"))) continue;
        if (!equal(seal(key, "pc", dice, turn), pick(hi.text, "proof"))) { kind = "stranger"; continue; }
        Reply r = call("http://" + place + "/api/app", turn + "." + seal(key, "app", turn, hash(body)), body);
        if (r.status == 401) { kind = "stranger"; continue; }
        if (!equal(seal(key, "answer", turn, hash(r.text)), r.proof)) continue;
        r.place = place;
        return r;
      } catch (IOException notHere) { /* 寝ているか、外にいる。次の番地へ */ }
    }
    throw new Trouble(kind);
  }

  private static Reply call(String url, String mark, String body) throws IOException {
    HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection(Proxy.NO_PROXY);
    try {
      c.setConnectTimeout(CONNECT);
      c.setReadTimeout(body == null ? CONNECT : WAIT);
      c.setInstanceFollowRedirects(false);
      c.setUseCaches(false);
      c.setRequestProperty("Connection", "close");                    // 前のつながりを使い回すと、同じ頼みが2度届くことがある
      if (body != null) {
        byte[] sent = body.getBytes(UTF8);
        c.setDoOutput(true);
        c.setFixedLengthStreamingMode(sent.length);
        c.setRequestProperty("Content-Type", "application/json");
        c.setRequestProperty("X-Houfu-App", mark);
        c.getOutputStream().write(sent);
      }
      int status = c.getResponseCode();
      String proof = c.getHeaderField("X-Houfu-Proof");
      InputStream in = status < 400 ? c.getInputStream() : c.getErrorStream();
      ByteArrayOutputStream o = new ByteArrayOutputStream();
      if (in != null) try {
        byte[] b = new byte[16384];
        for (int n; (n = in.read(b)) > 0; ) { o.write(b, 0, n); if (o.size() > MOST) throw new IOException("大きすぎます"); }
      } finally { in.close(); }
      return new Reply(status, new String(o.toByteArray(), UTF8), proof == null ? "" : proof);
    } finally { c.disconnect(); }
  }

  /** 返事のいちばん外側にある、英数字だけの短い値 */
  private static String pick(String json, String name) {
    Matcher m = Pattern.compile("\"" + name + "\":\"([a-z0-9]{1,64})\"").matcher(json);
    return m.find() ? m.group(1) : "";
  }
  private static boolean equal(String a, String b) { return MessageDigest.isEqual(a.getBytes(UTF8), b.getBytes(UTF8)); }
  static String dice() { byte[] b = new byte[16]; new SecureRandom().nextBytes(b); return hex(b); }

  static String seal(String key, String... words) {
    try {
      StringBuilder s = new StringBuilder();
      for (String w : words) { if (s.length() > 0) s.append('\n'); s.append(w); }
      Mac mac = Mac.getInstance("HmacSHA256");
      mac.init(new SecretKeySpec(key.getBytes(UTF8), "HmacSHA256"));
      return hex(mac.doFinal(s.toString().getBytes(UTF8)));
    } catch (GeneralSecurityException e) { throw new IllegalStateException(e); }
  }
  static String hash(String s) {
    try { return hex(MessageDigest.getInstance("SHA-256").digest(s.getBytes(UTF8))); } catch (GeneralSecurityException e) { throw new IllegalStateException(e); }
  }
  private static String hex(byte[] b) {
    StringBuilder s = new StringBuilder();
    for (byte x : b) s.append(Character.forDigit(x >> 4 & 15, 16)).append(Character.forDigit(x & 15, 16));
    return s.toString();
  }
}
