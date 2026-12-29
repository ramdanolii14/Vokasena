package id.vokasena.app;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.view.*;
import android.webkit.*;
import android.widget.*;

import java.io.*;
import java.net.URI;
import java.util.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final int RED = 0xffbf1e3a, INK = 0xff241e23, SUB = 0xff6b6268;
    private static final int FILES=10, MEDIA=11, LOCATION=12, SAVE=13;
    private static final String LOCAL = "http://localhost:8080";
    private static final String CSP = "default-src 'self'; img-src 'self' https: blob:; "
            + "connect-src 'self'; worker-src 'self'; media-src 'self' blob:; object-src 'none'; "
            + "frame-ancestors 'none'; frame-src 'none'; base-uri 'none'; form-action 'self'";
    private FrameLayout frame;
    private WebView web;
    private SharedPreferences preferences;
    private volatile String origin;
    private ValueCallback<Uri[]> picker;
    private PermissionRequest permission;
    private GeolocationPermissions.Callback geo;
    private String geoOrigin;
    private String saveUrl;
    private final ExecutorService writer = Executors.newSingleThreadExecutor();
    private volatile boolean exporting;
    private WebMessagePort port;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        preferences = getSharedPreferences("settings", MODE_PRIVATE);
        frame = new FrameLayout(this);
        frame.setOnApplyWindowInsetsListener((v, insets) -> {
            v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });
        setContentView(frame);
        String last = preferences.getString("origin", "");
        if (last.isEmpty()) setup(""); else launch(last);
    }

    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }
    private TextView label(String text, int size, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(text);
        t.setTextSize(size);
        t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setLineSpacing(dp(3), 1);
        return t;
    }

    private GradientDrawable rounded(int color) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(dp(15));
        return d;
    }

    private void toast(String message) { Toast.makeText(this, message, Toast.LENGTH_LONG).show(); }

    private void setup(String error) {
        dispose();
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        LinearLayout body = new LinearLayout(this);
        body.setOrientation(LinearLayout.VERTICAL);
        body.setGravity(Gravity.CENTER_VERTICAL);
        body.setPadding(dp(26),dp(26),dp(26),dp(30));
        scroll.addView(body);
        ImageView mark = new ImageView(this);
        mark.setImageResource(getApplicationInfo().icon);
        mark.setBackground(rounded(RED));
        mark.setClipToOutline(true);
        body.addView(mark,dp(60),dp(60));
        TextView title = label("Vokasena",35,INK,true);
        title.setLetterSpacing(-0.045f);
        title.setPadding(0,dp(12),0,dp(8));
        body.addView(title);
        body.addView(label("Hubungkan ke server Vokasena untuk masuk dengan email dan mulai mengobrol.",16,SUB,false));
        TextView caption = label("Alamat server",14,INK,true);
        caption.setPadding(0,dp(32),0,dp(9));
        body.addView(caption);
        EditText url = new EditText(this);
        url.setSingleLine();
        url.setHint("https://chat.contoh.id");
        url.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        url.setText(preferences.getString("origin",""));
        url.setTextSize(16);
        url.setBackground(rounded(0xfff6f3f4));
        url.setPadding(dp(16),dp(15),dp(16),dp(15));
        body.addView(url);
        TextView hint = label(error,13,RED,false);
        hint.setPadding(0,dp(6),0,dp(8));
        body.addView(hint);
        Button connect = new Button(this);
        connect.setText("Lanjutkan");
        connect.setAllCaps(false);
        connect.setTextSize(16);
        connect.setTextColor(Color.WHITE);
        connect.setBackground(rounded(RED));
        body.addView(connect,-1,dp(54));
        connect.setOnClickListener(v -> {
            String target = canonical(url.getText().toString().trim());
            if (target == null) {
                hint.setText("Masukkan alamat HTTPS tanpa path, atau pilih server USB.");
                return;
            }
            String old = preferences.getString("origin","");
            if (!old.isEmpty() && !old.equals(target)) {
                new AlertDialog.Builder(this).setTitle("Ganti server?")
                    .setMessage("Riwayat dan kunci akun tetap terikat ke alamat lama. Hanya gunakan server yang kamu percaya.")
                    .setPositiveButton("Ganti",(d,b)->launch(target)).setNegativeButton("Batal",null).show();
            } else launch(target);
        });
        TextView usb = label("Uji lewat USB",15,RED,true);
        usb.setGravity(Gravity.CENTER);
        usb.setPadding(0,dp(19),0,dp(19));
        usb.setOnClickListener(v -> {
            url.setText(LOCAL);
            hint.setText("Jalankan server di laptop dan adb reverse tcp:8080 tcp:8080.");
        });
        body.addView(usb);
        body.addView(label("Gunakan server tepercaya. Kunci akun disimpan di aplikasi ini. Menghapus data aplikasi akan menghilangkan kunci.",13,SUB,false));
        frame.removeAllViews();
        frame.addView(scroll);
    }

    private static String canonical(String raw) {
        if (raw.equals(LOCAL) || raw.equals(LOCAL+"/")) return LOCAL;
        try {
            URI u = new URI(raw);
            if (!"https".equalsIgnoreCase(u.getScheme()) || u.getHost()==null ||
                    u.getRawUserInfo()!=null || u.getRawQuery()!=null || u.getRawFragment()!=null ||
                    !(u.getRawPath().isEmpty() || u.getRawPath().equals("/")) ||
                    u.getPort()>65535 || u.getPort()==0) return null;
            int p = u.getPort();
            return "https://" + u.getHost().toLowerCase(Locale.ROOT) + (p==-1 || p==443 ? "" : ":"+p);
        } catch (Exception e) { return null; }
    }

    private boolean trusted(Uri uri) {
        return origin != null && origin.equals(uri.getScheme()+"://"+uri.getEncodedAuthority());
    }

    private WebResourceResponse asset(WebResourceRequest request) {
        Uri uri = request.getUrl();
        if (!trusted(uri) || !"GET".equals(request.getMethod())) return null;
        String path = uri.getEncodedPath();
        if (!path.matches("/(|index[.]html|[a-z]+[.]js|style[.]css|icon[.]svg|app[.]webmanifest)")) return null;
        String file = path.equals("/") ? "index.html" : path.substring(1);
        String mime = file.endsWith(".js") ? "text/javascript" : file.endsWith(".css") ? "text/css"
            : file.endsWith(".svg") ? "image/svg+xml" : file.endsWith(".html") ? "text/html" : "application/manifest+json";
        Map<String,String> headers = new HashMap<>();
        headers.put("Content-Security-Policy",CSP);
        headers.put("Referrer-Policy","no-referrer");
        headers.put("Cache-Control","no-store");
        try {
            return new WebResourceResponse(mime,"UTF-8",200,"OK",headers,getAssets().open(file));
        } catch(IOException e) { return new WebResourceResponse("text/plain","UTF-8",null); }
    }

    private void launch(String server) {
        dispose();
        origin = server;
        preferences.edit().putString("origin",server).apply();
        WebView w = web = new WebView(this);
        WebSettings settings = w.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setGeolocationEnabled(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setUserAgentString(settings.getUserAgentString()+" VokasenaAndroid/0.1");
        CookieManager.getInstance().setAcceptThirdPartyCookies(w,false);
        ServiceWorkerController.getInstance().setServiceWorkerClient(new ServiceWorkerClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebResourceRequest req) {
                return asset(req);
            }
        });
        w.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                return asset(req);
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (trusted(u) && "/".equals(u.getPath())) return false;
                if (trusted(u) && u.getPath().startsWith("/local/")) {
                    save(u.toString(),"lampiran");
                } else if ("https".equals(u.getScheme()) && "www.openstreetmap.org".equals(u.getHost())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW,u)); }
                    catch(ActivityNotFoundException e) { toast("Browser tidak tersedia"); }
                }
                return true;
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest req, WebResourceError e) {
                if (v==web && req.isForMainFrame()) frame.post(()->setup("Periksa koneksi dan alamat server."));
            }
        });
        w.setWebChromeClient(new Chrome());
        w.setDownloadListener((url,ua,cd,type,length)->save(url,URLUtil.guessFileName(url,cd,type)));
        frame.removeAllViews();
        frame.addView(w);
        w.loadUrl(server+"/");
    }

    private class Chrome extends WebChromeClient {
        @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
            if (v!=web || picker!=null || !trusted(Uri.parse(v.getUrl()))) return false;
            Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            i.addCategory(Intent.CATEGORY_OPENABLE);
            i.setType("*/*");
            ArrayList<String> types = new ArrayList<>();
            for (String t:params.getAcceptTypes()) {
                for (String part:t.split(",")) if (part.contains("/")) types.add(part.trim());
            }
            if (!types.isEmpty()) i.putExtra(Intent.EXTRA_MIME_TYPES,types.toArray(new String[0]));
            picker = cb;
            try { startActivityForResult(i, FILES); }
            catch (ActivityNotFoundException e) { picker=null; cb.onReceiveValue(null); }
            return true;
        }

        @Override public void onPermissionRequest(PermissionRequest req) {
            runOnUiThread(()->{
                if (web==null || !trusted(req.getOrigin()) || permission!=null || geo!=null) {
                    req.deny();
                    return;
                }
                List<String> needed = new ArrayList<>();
                for (String resource:req.getResources()) {
                    if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) needed.add(Manifest.permission.RECORD_AUDIO);
                    else if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) needed.add(Manifest.permission.CAMERA);
                    else { req.deny(); return; }
                }
                permission=req;
                requestPermissions(needed.toArray(new String[0]),MEDIA);
            });
        }
        @Override public void onPermissionRequestCanceled(PermissionRequest req) {
            if (permission==req) permission=null;
        }
        @Override public void onGeolocationPermissionsShowPrompt(String site, GeolocationPermissions.Callback cb) {
            if (!trusted(Uri.parse(site)) || geo!=null || permission!=null) {
                cb.invoke(site,false,false);
                return;
            }
            geoOrigin=site;
            geo=cb;
            requestPermissions(new String[]{Manifest.permission.ACCESS_COARSE_LOCATION,
                    Manifest.permission.ACCESS_FINE_LOCATION},LOCATION);
        }
    }

    @Override public void onRequestPermissionsResult(int code,String[] names,int[] results) {
        super.onRequestPermissionsResult(code,names,results);
        if (code==MEDIA && permission!=null) {
            boolean ok=results.length>0 && trusted(permission.getOrigin());
            for (int result:results) ok &= result==PackageManager.PERMISSION_GRANTED;
            if (ok) permission.grant(permission.getResources()); else permission.deny();
            permission=null;
        } else if (code==LOCATION && geo!=null) {
            geo.invoke(geoOrigin,trusted(Uri.parse(geoOrigin)) &&
                    checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION)==PackageManager.PERMISSION_GRANTED,false);
            geo=null;
        }
    }

    private void save(String url,String name) {
        Uri uri=Uri.parse(url);
        if (exporting || saveUrl!=null || !trusted(uri) ||
                !uri.getPath().matches("/local/[a-f0-9]{64}/[a-f0-9]{32}")) return;
        Intent pick = new Intent(Intent.ACTION_CREATE_DOCUMENT).setType("application/octet-stream")
                .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_TITLE,name);
        saveUrl=url;
        try { startActivityForResult(pick,SAVE); }
        catch (ActivityNotFoundException e) { saveUrl=null; toast("Pemilih berkas tidak tersedia"); }
    }

    @Override protected void onActivityResult(int code,int result,Intent data) {
        super.onActivityResult(code,result,data);
        Uri uri = result==RESULT_OK && data!=null ? data.getData() : null;
        if (uri!=null && !"content".equals(uri.getScheme())) uri=null;
        if (code==FILES && picker!=null) {
            picker.onReceiveValue(uri==null ? null : new Uri[]{uri});
            picker=null;
        } else if (code==SAVE && saveUrl!=null) {
            String url=saveUrl;
            saveUrl=null;
            if (uri!=null && web!=null && trusted(Uri.parse(url))) export(uri,url);
        }
    }

    // One origin-scoped message port per user-selected destination, with backpressure.
    private void export(Uri destination,String url) {
        WebMessagePort[] pair=web.createWebMessageChannel();
        port=pair[0];
        exporting=true;
        port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            OutputStream stream;
            long total;
            @Override public void onMessage(WebMessagePort channel,WebMessage message) {
                writer.execute(()->{
                    try {
                        String s=message.getData();
                        if (stream==null) stream=getContentResolver().openOutputStream(destination,"w");
                        if (stream==null || s==null || s.length()>360000) throw new IOException();
                        if ("done".equals(s)) {
                            stream.close();
                            finishExport(channel,"Tersimpan");
                            return;
                        }
                        if (!s.startsWith("data:")) throw new IOException();
                        byte[] block=android.util.Base64.decode(s.substring(5),android.util.Base64.NO_WRAP);
                        total+=block.length;
                        if (total>4000000000L) throw new IOException();
                        stream.write(block);
                        runOnUiThread(()->{ if (port==channel) channel.postMessage(new WebMessage("next")); });
                    } catch (Exception e) {
                        try { if (stream!=null) stream.close(); } catch (IOException ignored) {}
                        finishExport(channel,"Gagal menyimpan berkas");
                    }
                });
            }
        });
        web.postWebMessage(new WebMessage(url,new WebMessagePort[]{pair[1]}),Uri.parse(origin));
    }

    private void finishExport(WebMessagePort channel,String message) {
        runOnUiThread(()->{
            if (port!=channel) return;
            channel.close();
            port=null;
            exporting=false;
            toast(message);
        });
    }

    @Override public void onBackPressed() {
        if (web==null) { super.onBackPressed(); return; }
        web.evaluateJavascript("(function(){const d=document.querySelector('dialog[open]');"
                +"if(d){document.getElementById(d.id==='call'?'hang':'close').click();return true}"
                +"if(document.querySelector('main.open')){document.getElementById('back').click();return true}"
                +"return false})()", result->{
            if (!"true".equals(result)) new AlertDialog.Builder(this).setTitle("Vokasena")
                .setMessage(origin).setPositiveButton("Tutup",(d,b)->moveTaskToBack(true))
                .setNeutralButton("Atur server",(d,b)->{if (!exporting) setup(""); else toast("Tunggu sampai berkas tersimpan");})
                .setNegativeButton("Batal",null).show();
        });
    }
    private void dispose() {
        if (web==null) return;
        if (picker!=null) picker.onReceiveValue(null);
        picker=null;
        permission=null;
        geo=null;
        origin=null;
        ServiceWorkerController.getInstance().setServiceWorkerClient(null);
        frame.removeAllViews();
        web.stopLoading();
        web.destroy();
        web=null;
    }
    @Override protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }
    @Override protected void onDestroy() {
        dispose();
        if (port!=null) port.close();
        writer.shutdown();
        super.onDestroy();
    }
}
