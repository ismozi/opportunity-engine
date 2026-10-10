package dev.oe.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.inputmethod.EditorInfo;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

/**
 * The whole app: one WebView on your own dashboard, plus the two native things a web page can't do well — real
 * haptics and system bars in the page's colors (window.OEApp, see apps/dashboard/app/components/feel.tsx).
 *
 * First run (or "Change server"): paste the pairing link `pnpm start` prints (http://100.x.y.z:3000/?pair=…), or open
 * oeapp://connect?u=<that link>. The link is loaded once so the dashboard sets its pairing cookie in this WebView; only
 * the origin (scheme://host:port) is kept. Links to anywhere else open in your browser, never in here.
 */
public class MainActivity extends Activity {
    private static final String PREFS = "oe";
    private static final String KEY_ORIGIN = "origin";
    private static final String START_PATH = "/pitches";

    private FrameLayout root;
    private WebView web;
    private View overlay;
    private boolean offlineShown;
    private boolean mainFrameFailed;
    private final Handler handler = new Handler(Looper.getMainLooper());
    /** While the offline screen is up (and the app in front), try again every few seconds. */
    private final Runnable autoRetry = new Runnable() {
        @Override
        public void run() {
            if (!offlineShown) return;
            web.reload();
            handler.postDelayed(this, 5000);
        }
    };
    private String origin;
    private int barColor;
    private boolean darkBars;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        darkBars = isNight();
        barColor = darkBars ? Color.parseColor("#0f0f0e") : Color.parseColor("#f7f7f5");

        root = new FrameLayout(this);
        root.setBackgroundColor(barColor);
        // Android 11+: edge to edge, the system bars draw over our background color and the WebView sits between them
        // (and above the keyboard). Older: the bars are colored instead (applyBars).
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                int types = WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime();
                android.graphics.Insets i = insets.getInsets(types);
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(root);
        applyBars();

        web = buildWebView();
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::goBack);
        }

        origin = getSharedPreferences(PREFS, MODE_PRIVATE).getString(KEY_ORIGIN, null);
        if (!handleConnectIntent(getIntent())) {
            if (origin == null) showSetup(null);
            else if (state != null) web.restoreState(state);
            else web.loadUrl(origin + START_PATH);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        handleConnectIntent(intent);
    }

    /** oeapp://connect?u=<pairing link> */
    private boolean handleConnectIntent(Intent intent) {
        Uri data = intent == null ? null : intent.getData();
        if (data == null || !"oeapp".equals(data.getScheme())) return false;
        String link = data.getQueryParameter("u");
        if (link == null || !connect(link)) {
            showSetup("That link isn't a dashboard address. Paste the pairing link `pnpm start` prints.");
        }
        return true;
    }

    /** Saves the link's origin and opens the link itself (which pairs this device and redirects). */
    private boolean connect(String link) {
        Uri u = Uri.parse(link.trim());
        String scheme = u.getScheme();
        if (u.getHost() == null || !("http".equals(scheme) || "https".equals(scheme))) return false;
        origin = scheme + "://" + u.getHost() + (u.getPort() > 0 ? ":" + u.getPort() : "");
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_ORIGIN, origin).apply();
        hideOverlay();
        String q = u.getQueryParameter("pair");
        // Pair, then land on the pitches: the dashboard drops ?pair= after setting the cookie.
        web.loadUrl(q != null ? origin + START_PATH + "?pair=" + Uri.encode(q) : origin + START_PATH);
        return true;
    }

    @SuppressLint({"SetJavaScriptEnabled", "JavascriptInterface"})
    private WebView buildWebView() {
        // Debug builds only (pnpm android:build --debug): lets adb inspect and drive the page (scripts/android-check.ts).
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
        WebView w = new WebView(this);
        w.setBackgroundColor(barColor);
        w.setOverScrollMode(View.OVER_SCROLL_NEVER);
        w.setHapticFeedbackEnabled(true);
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false); // reels start with sound once you've opened them
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setTextZoom(100);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setUserAgentString(s.getUserAgentString() + " OEApp/1");
        CookieManager.getInstance().setAcceptCookie(true);

        // Reachable from every frame (agent pages included): only harmless calls live here.
        w.addJavascriptInterface(new Bridge(), "OEApp");

        w.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (origin != null && origin.equals(u.getScheme() + "://" + u.getHost() + (u.getPort() > 0 ? ":" + u.getPort() : ""))) return false;
                // Sources, docs, anything outside the dashboard: your browser.
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "No app can open " + u.getHost(), Toast.LENGTH_SHORT).show();
                }
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                mainFrameFailed = false;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
                if (req.isForMainFrame()) {
                    mainFrameFailed = true;
                    showOffline(String.valueOf(err.getDescription()));
                }
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest req, android.webkit.WebResourceResponse res) {
                int code = res.getStatusCode();
                if (req.isForMainFrame() && (code == 401 || code == 403)) {
                    showSetup("This phone isn't paired with the dashboard (or the pairing was reset). Paste the pairing link again.");
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                CookieManager.getInstance().flush();
                // Back online (a reload, the page's own refresh, a link): the offline screen goes away by itself.
                if (offlineShown && !mainFrameFailed && url != null && url.startsWith("http")) hideOverlay();
            }
        });

        // MP4s and other downloads go through the system's download manager, with this session's pairing cookie.
        w.setDownloadListener((url, userAgent, contentDisposition, mimeType, length) -> {
            try {
                DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url));
                r.addRequestHeader("Cookie", CookieManager.getInstance().getCookie(url));
                r.addRequestHeader("User-Agent", userAgent);
                r.setMimeType(mimeType);
                r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, URLUtil.guessFileName(url, contentDisposition, mimeType));
                ((DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE)).enqueue(r);
                Toast.makeText(this, "Downloading…", Toast.LENGTH_SHORT).show();
            } catch (Exception e) {
                Toast.makeText(this, "Download failed: " + e.getMessage(), Toast.LENGTH_LONG).show();
            }
        });
        return w;
    }

    /** window.OEApp */
    private class Bridge {
        @JavascriptInterface
        public void haptic(String kind) {
            runOnUiThread(() -> {
                int c;
                switch (kind == null ? "" : kind) {
                    case "tick":
                        c = HapticFeedbackConstants.CLOCK_TICK;
                        break;
                    case "success":
                        c = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R ? HapticFeedbackConstants.CONFIRM : HapticFeedbackConstants.VIRTUAL_KEY;
                        break;
                    case "warn":
                        c = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R ? HapticFeedbackConstants.REJECT : HapticFeedbackConstants.LONG_PRESS;
                        break;
                    case "heavy":
                        c = HapticFeedbackConstants.LONG_PRESS;
                        break;
                    default:
                        c = HapticFeedbackConstants.VIRTUAL_KEY;
                }
                web.performHapticFeedback(c);
            });
        }

        @JavascriptInterface
        public void bars(String color, boolean dark) {
            int parsed;
            try {
                parsed = Color.parseColor(color == null ? "" : color.trim());
            } catch (IllegalArgumentException e) {
                return;
            }
            runOnUiThread(() -> {
                barColor = parsed;
                darkBars = dark;
                root.setBackgroundColor(parsed);
                applyBars();
            });
        }
    }

    @SuppressWarnings("deprecation")
    private void applyBars() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                c.setSystemBarsAppearance(darkBars ? 0 : light, light);
            }
        } else {
            int flags = darkBars ? 0 : (View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
            getWindow().getDecorView().setSystemUiVisibility(flags);
            getWindow().setStatusBarColor(barColor);
            getWindow().setNavigationBarColor(barColor);
        }
    }

    // ─────────────────────────── native screens: setup and offline ───────────────────────────

    private void showSetup(String error) {
        LinearLayout box = panel();
        box.addView(title("Connect to your dashboard"));
        box.addView(body("On your Mac, set OE_DASHBOARD_LAN=1 in .env and run pnpm start. Paste the pairing link it prints — the Tailscale one works from anywhere on your tailnet."));
        EditText field = new EditText(this);
        field.setHint("http://100.x.y.z:3000/?pair=…");
        field.setSingleLine(true);
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        field.setImeOptions(EditorInfo.IME_ACTION_GO);
        field.setTextColor(ink());
        field.setHintTextColor(muted());
        if (origin != null) field.setText(origin);
        box.addView(field, matchWidth(dp(16)));
        TextView err = body(error == null ? "" : error);
        err.setTextColor(Color.parseColor("#d03b3b"));
        box.addView(err);
        Button go = primaryButton("Connect");
        Runnable submit = () -> {
            if (!connect(field.getText().toString())) {
                err.setText("Paste the whole link, starting with http://");
                field.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS);
            }
        };
        go.setOnClickListener(v -> submit.run());
        field.setOnEditorActionListener((v, actionId, ev) -> {
            submit.run();
            return true;
        });
        box.addView(go, matchWidth(dp(12)));
        showOverlay(box);
    }

    private void showOffline(String why) {
        LinearLayout box = panel();
        box.addView(title("Can't reach your Mac"));
        box.addView(body("Is Tailscale on (here and on the Mac), and is the dashboard running there (pnpm start)?\n\n" + origin + "\n" + why));
        Button retry = primaryButton("Try again");
        retry.setOnClickListener(v -> {
            v.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
            hideOverlay();
            web.reload();
        });
        box.addView(retry, matchWidth(dp(20)));
        Button change = plainButton("Change server");
        change.setOnClickListener(v -> showSetup(null));
        box.addView(change, matchWidth(dp(8)));
        showOverlay(box);
        offlineShown = true;
        handler.removeCallbacks(autoRetry);
        handler.postDelayed(autoRetry, 5000);
    }

    private void showOverlay(View v) {
        hideOverlay();
        FrameLayout wrap = new FrameLayout(this);
        wrap.setBackgroundColor(barColor);
        wrap.setClickable(true);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER);
        wrap.addView(v, lp);
        root.addView(wrap, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        overlay = wrap;
        wrap.setAlpha(0f);
        wrap.animate().alpha(1f).setDuration(180).start();
    }

    private void hideOverlay() {
        if (overlay != null) root.removeView(overlay);
        overlay = null;
        offlineShown = false;
    }

    private LinearLayout panel() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(28), dp(24), dp(28), dp(24));
        return box;
    }

    private TextView title(String text) {
        TextView t = new TextView(this);
        t.setText(text);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, 24);
        t.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        t.setTextColor(ink());
        return t;
    }

    private TextView body(String text) {
        TextView t = new TextView(this);
        t.setText(text);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        t.setLineSpacing(0, 1.25f);
        t.setTextColor(muted());
        t.setPadding(0, dp(10), 0, 0);
        return t;
    }

    private Button primaryButton(String label) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        b.setTextColor(isNight() ? Color.parseColor("#0f0f0e") : Color.WHITE);
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(14));
        bg.setColor(ink());
        b.setBackground(bg);
        b.setMinHeight(dp(52));
        return b;
    }

    private Button plainButton(String label) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        b.setTextColor(ink());
        b.setBackgroundColor(Color.TRANSPARENT);
        return b;
    }

    private LinearLayout.LayoutParams matchWidth(int top) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = top;
        return lp;
    }

    private boolean isNight() {
        return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    private int ink() {
        return isNight() ? Color.parseColor("#f2f2ef") : Color.parseColor("#141413");
    }

    private int muted() {
        return isNight() ? Color.parseColor("#c3c2b7") : Color.parseColor("#52514e");
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    // ─────────────────────────── lifecycle ───────────────────────────

    /** Back: closes a setup/offline screen, then walks the dashboard's history, then leaves. */
    private void goBack() {
        if (overlay != null && origin != null) hideOverlay();
        else if (web.canGoBack()) web.goBack();
        else finish();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        goBack(); // Android 12 and older; 13+ uses the callback registered in onCreate
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onPause() {
        super.onPause();
        handler.removeCallbacks(autoRetry);
        CookieManager.getInstance().flush();
        web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        if (offlineShown) handler.post(autoRetry);
    }
}
