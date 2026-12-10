package com.dcspace.app;

import android.app.DownloadManager;
import android.content.Context;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.webkit.CookieManager;
import android.webkit.URLUtil;
import android.widget.Toast;
import com.getcapacitor.BridgeActivity;
import java.net.URLDecoder;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class MainActivity extends BridgeActivity {

    private static final Pattern ENCODED_NAME = Pattern.compile("filename\\*\\s*=\\s*(?:UTF-8|utf-8)''([^;]+)");
    private static final Pattern PLAIN_NAME = Pattern.compile("filename\\s*=\\s*\"?([^\";]+)\"?");

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // The app's web view cannot show PDFs (certificates, event files), and without a
        // download handler tapping one did nothing. Download it with the signed-in
        // session instead; Android shows it in the download notification to open.
        bridge.getWebView().setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) -> {
            try {
                String fileName = fileNameFor(url, contentDisposition, mimeType);
                DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
                String cookies = CookieManager.getInstance().getCookie(url);
                if (cookies != null) request.addRequestHeader("Cookie", cookies);
                request.addRequestHeader("User-Agent", userAgent);
                request.setMimeType(mimeType);
                request.setTitle(fileName);
                request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName);
                DownloadManager manager = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
                manager.enqueue(request);
                Toast.makeText(this, "Downloading " + fileName, Toast.LENGTH_SHORT).show();
            } catch (Exception error) {
                Toast.makeText(this, "Couldn't download the file. Please try again.", Toast.LENGTH_LONG).show();
            }
        });
    }

    /**
     * Use the file name the server sends (e.g. "Certificate - ASCEND 2026.pdf").
     * Android's own guess only reads it for "attachment" downloads, so for the
     * site's "inline" PDFs it fell back to the last part of the address ("download.pdf").
     */
    private static String fileNameFor(String url, String contentDisposition, String mimeType) {
        if (contentDisposition != null) {
            Matcher encoded = ENCODED_NAME.matcher(contentDisposition);
            if (encoded.find()) {
                try {
                    String name = safeName(URLDecoder.decode(encoded.group(1).trim(), "UTF-8"));
                    if (!name.isEmpty()) return name;
                } catch (Exception ignored) {
                    // Fall through to the plain name.
                }
            }
            Matcher plain = PLAIN_NAME.matcher(contentDisposition);
            if (plain.find()) {
                String name = safeName(plain.group(1).trim());
                if (!name.isEmpty()) return name;
            }
        }
        return URLUtil.guessFileName(url, contentDisposition, mimeType);
    }

    /** Characters a file name in Downloads can't contain. */
    private static String safeName(String name) {
        return name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
    }
}
