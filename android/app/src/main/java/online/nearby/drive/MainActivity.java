package online.nearby.drive;

import android.Manifest;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.os.Bundle;
import android.webkit.GeolocationPermissions;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.net.URI;
import java.util.Collections;
import java.util.Locale;

public final class MainActivity extends AppCompatActivity {
    private static final String HOST = "nearby-routing-ttndwd.vercel.app";
    private static final String ORIGIN = "https://" + HOST;
    private static final String COARSE = Manifest.permission.ACCESS_COARSE_LOCATION;
    private static final String FINE = Manifest.permission.ACCESS_FINE_LOCATION;
    private WebView web;
    private AlertDialog dialog;
    private GeolocationPermissions.Callback geo;
    private String geoOrigin;
    private boolean requesting;
    private final ActivityResultLauncher<String[]> location =
        registerForActivityResult(new ActivityResultContracts.RequestMultiplePermissions(), result -> {
            requesting = false;
            answerGeo(hasLocation() && activePage());
        });

    private static boolean trusted(String url) {
        if (url == null) return false;
        try {
            URI uri = URI.create(url);
            return "https".equalsIgnoreCase(uri.getScheme()) && HOST.equalsIgnoreCase(uri.getHost())
                && uri.getRawUserInfo() == null && (uri.getPort() == -1 || uri.getPort() == 443);
        } catch (IllegalArgumentException invalid) {
            return false;
        }
    }

    private boolean activePage() {
        return web != null && !isFinishing() && !isDestroyed() && trusted(web.getUrl());
    }

    private boolean hasLocation() {
        return checkSelfPermission(COARSE) == PackageManager.PERMISSION_GRANTED
            || checkSelfPermission(FINE) == PackageManager.PERMISSION_GRANTED;
    }

    private void answerGeo(boolean allow) {
        GeolocationPermissions.Callback pending = geo;
        String origin = geoOrigin;
        geo = null;
        geoOrigin = null;
        if (pending != null) pending.invoke(origin, allow, false);
    }

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView()).setAppearanceLightStatusBars(true);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(242, 242, 255));
        ViewCompat.setOnApplyWindowInsetsListener(root, (view, insets) -> {
            Insets padding = insets.getInsets(WindowInsetsCompat.Type.systemBars()
                | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            view.setPadding(padding.left, padding.top, padding.right, padding.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        web = new WebView(this);
        root.addView(web);
        setContentView(root);
        ViewCompat.requestApplyInsets(root);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setGeolocationEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        // Refuse popups via WebChromeClient's default onCreateWindow.
        settings.setSupportMultipleWindows(true);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return r.isForMainFrame() && !trusted(r.getUrl().toString());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                if (r.isForMainFrame() && !trusted(r.getUrl().toString()))
                    return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
                return null;
            }
            @Override public void onPageStarted(WebView v, String url, Bitmap icon) {
                answerGeo(false);
                if (dialog != null) dialog.dismiss();
                if (!trusted(url)) {
                    v.stopLoading();
                    retry();
                }
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError error) {
                if (r.isForMainFrame()) retry();
            }
            @Override public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse error) {
                if (r.isForMainFrame()) retry();
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback cb) {
                if (!trusted(origin) || !activePage() || requesting) {
                    cb.invoke(origin, false, false);
                } else if (hasLocation()) {
                    cb.invoke(origin, true, false);
                } else {
                    geo = cb;
                    geoOrigin = origin;
                    requesting = true;
                    location.launch(new String[]{COARSE, FINE});
                }
            }
            @Override public void onGeolocationPermissionsHidePrompt() {
                geo = null;
                geoOrigin = null;
            }
        });
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web, "NearbyAndroid", Collections.singleton(ORIGIN),
                (view, message, source, mainFrame, reply) -> {
                    if (view == web && mainFrame && trusted(source.toString()) && activePage()
                        && message.getType() == WebMessageCompat.TYPE_STRING) receive(message.getData());
                });
        }
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                if (!activePage()) {
                    finish();
                    return;
                }
                // Nearby's place and search sheets are local React state and
                // have no browser history entry. Reuse their Escape handler.
                web.evaluateJavascript(
                    "(() => {if (!document.querySelector('main.selected, main.searching, main .sheet.expanded')) return false;"
                    + "window.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape'})); return true;})()",
                    handled -> {
                        if (web == null || isFinishing() || "true".equals(handled)) return;
                        if (web.canGoBack()) web.goBack();
                        else finish();
                    });
            }
        });
        web.loadUrl(ORIGIN + "/");
    }

    private AlertDialog.Builder prompt(String title, String text) {
        return new AlertDialog.Builder(this, android.R.style.Theme_Material_Light_Dialog_Alert)
            .setTitle(title).setMessage(text);
    }

    private void retry() {
        if (isFinishing() || isDestroyed() || (dialog != null && dialog.isShowing())) return;
        dialog = prompt("Nearby", "မြေပုံဖွင့်မရသေးပါ။ အင်တာနက်ချိတ်ဆက်မှု စစ်ပေးပါ။")
            .setPositiveButton("ပြန်စမ်းရန်", (d, which) -> web.loadUrl(ORIGIN + "/"))
            .setNegativeButton("ပိတ်ရန်", (d, which) -> finish())
            .setOnCancelListener(d -> finish()).show();
    }

    private void receive(String payload) {
        if (payload == null || payload.length() > 1024 || !hasWindowFocus()
            || (dialog != null && dialog.isShowing())) return;
        try {
            JSONObject data = new JSONObject(payload);
            if (data.length() != 4 || !"google-drive".equals(data.opt("type"))
                || !(data.opt("lat") instanceof Number) || !(data.opt("lon") instanceof Number)
                || !(data.opt("title") instanceof String)) return;
            double lat = data.getDouble("lat"), lon = data.getDouble("lon");
            String title = data.getString("title").trim();
            if (!Double.isFinite(lat) || !Double.isFinite(lon) || Math.abs(lat) > 85.05112878
                || Math.abs(lon) > 180 || title.isEmpty() || title.length() > 100
                || title.matches("(?s).*[\\p{Cc}\\p{Zl}\\p{Zp}\\u202a-\\u202e\\u2066-\\u2069].*")) return;
            if (!BuildConfig.GOOGLE_READY) {
                dialog = prompt("Google · Follow me", "Google လမ်းညွှန်ကို အသုံးပြုနိုင်ဖို့ ငွေတောင်းခံမှု ကာကွယ်ချက်၊ API key နဲ့ အခမဲ့သုံးခွင့် ကန့်သတ်ချက်တွေ အတည်ပြုဖို့ လိုပါသေးတယ်။\n\nNearby မှာ လမ်းကြောင်း ဆက်ကြည့်နိုင်ပါတယ်။")
                    .setPositiveButton("Nearby Directions", (d, which) -> {
                        if (activePage()) web.evaluateJavascript("document.querySelector('.detail .directions')?.click()", null);
                    }).setNegativeButton("ပြန်သွားရန်", null).show();
                return;
            }
            String pin = String.format(Locale.US, "%s%n%.6f, %.6f", title, lat, lon);
            dialog = prompt("Google · Follow me", pin + "\n\nGoogle လမ်းညွှန်အတွက် ဖုန်းရဲ့ GPS တည်နေရာနဲ့ ဒီခရီးဆုံးကို Google ထံ ပို့ပြီး လမ်းတွက်ပါမယ်။ လမ်းကြောင်း ကွာနိုင်ပါတယ်။ ဆက်သွားမလား။")
                .setPositiveButton("လမ်းညွှန်စရန်", (d, which) -> {
                    if (activePage() && BuildConfig.GOOGLE_READY)
                        startActivity(new Intent(this, NavigationActivity.class)
                            .putExtra("lat", lat).putExtra("lon", lon).putExtra("title", title));
                }).setNegativeButton("မလုပ်တော့ပါ", null).show();
        } catch (JSONException ignored) {
            // Malformed messages never start navigation.
        }
    }

    @Override protected void onPause() {
        web.onPause();
        super.onPause();
    }

    @Override protected void onResume() {
        super.onResume();
        web.onResume();
    }

    @Override protected void onDestroy() {
        answerGeo(false);
        if (dialog != null) dialog.dismiss();
        if (web != null) {
            if (web.getParent() instanceof FrameLayout parent) parent.removeView(web);
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
