package online.nearby.drive;

import android.os.SystemClock;
import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

// No coordinates, destination, credentials or device IDs cross this boundary.
final class PermitClient {
    private static final String URL_STRING = "https://nearby-routing-ttndwd.vercel.app/api/nav-permit";
    static final class Limit extends IOException {}

    static Permit reserve() throws Exception {
        final long requested = SystemClock.elapsedRealtime();
        String nonce = UUID.randomUUID().toString().replace("-", "");
        byte[] body = new JSONObject().put("nonce", nonce).toString().getBytes(StandardCharsets.UTF_8);
        HttpsURLConnection http = (HttpsURLConnection) new URL(URL_STRING).openConnection();
        try {
            http.setRequestMethod("POST");
            http.setConnectTimeout(5500);
            http.setReadTimeout(6500);
            http.setUseCaches(false);
            http.setInstanceFollowRedirects(false);
            http.setDoOutput(true);
            http.setFixedLengthStreamingMode(body.length);
            http.setRequestProperty("Content-Type","application/json");
            http.setRequestProperty("Cache-Control","no-store");
            try (OutputStream out = http.getOutputStream()) { out.write(body); }
            int status = http.getResponseCode();
            if (status == 429) throw new Limit();
            if (status != 200 || http.getContentType() == null ||
                !http.getContentType().startsWith("application/json")) throw new IOException();
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            try (InputStream input = http.getInputStream()) {
                byte[] chunk = new byte[512];
                int n;
                while ((n = input.read(chunk)) != -1) {
                    if (buffer.size()+n>512) throw new IOException();
                    buffer.write(chunk,0,n);
                }
            }
            JSONObject data = new JSONObject(buffer.toString("UTF-8"));
            if (data.length()!=3 || !nonce.equals(data.opt("nonce")) ||
                    !(data.opt("remaining") instanceof Integer) ||
                    !(data.opt("remainingToday") instanceof Integer)) throw new IOException();
            return new Permit(requested, data.getInt("remaining"), data.getInt("remainingToday"));
        } finally { http.disconnect(); }
    }
}
