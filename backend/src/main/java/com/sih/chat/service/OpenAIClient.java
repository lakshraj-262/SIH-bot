package your.pkg.chat.service;

import okhttp3.*;
import okio.BufferedSource;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.io.IOException;

@Component
public class OpenAIClient {

  @Value("${openai.api.base:https://api.openai.com}")
  private String apiBase;

  @Value("${openai.api.key}")
  private String apiKey;

  @Value("${openai.model:gpt-4o-mini}")
  private String model;

  private final OkHttpClient http = new OkHttpClient();

  public String complete(String userMessage) throws IOException {
    String body = """
      {
        "model": "%s",
        "messages": [
          {"role":"system","content":"You are a helpful assistant."},
          {"role":"user","content": %s}
        ],
        "temperature": 0.7
      }
      """.formatted(model, jsonString(userMessage));

    Request req = new Request.Builder()
      .url(apiBase + "/v1/chat/completions")
      .header("Authorization", "Bearer " + apiKey)
      .header("Content-Type", "application/json")
      .post(RequestBody.create(body, MediaType.parse("application/json")))
      .build();

    try (Response resp = http.newCall(req).execute()) {
      if (!resp.isSuccessful()) throw new IOException("OpenAI HTTP " + resp.code());
      String json = resp.body().string();
      // Very simple extraction of content (robust parsing recommended)
      String marker = "\"content\":";
      int i = json.lastIndexOf(marker);
      if (i >= 0) {
        int start = json.indexOf('"', i + marker.length()) + 1;
        int end = json.indexOf('"', start);
        if (start > 0 && end > start) {
          return json.substring(start, end);
        }
      }
      return "";
    }
  }

  // Streams chunks through the provided StreamConsumer
  public void stream(String userMessage, StreamConsumer consumer) throws IOException {
    String body = """
      {
        "model": "%s",
        "messages": [
          {"role":"system","content":"You are a helpful assistant."},
          {"role":"user","content": %s}
        ],
        "temperature": 0.7,
        "stream": true
      }
      """.formatted(model, jsonString(userMessage));

    Request req = new Request.Builder()
      .url(apiBase + "/v1/chat/completions")
      .header("Authorization", "Bearer " + apiKey)
      .header("Content-Type", "application/json")
      .post(RequestBody.create(body, MediaType.parse("application/json")))
      .build();

    try (Response resp = http.newCall(req).execute()) {
      if (!resp.isSuccessful()) throw new IOException("OpenAI HTTP " + resp.code());
      BufferedSource source = resp.body().source();

      while (!source.exhausted()) {
        String line = source.readUtf8LineStrict();
        if (line == null) break;
        // OpenAI streaming lines are prefixed with "data: "
        if (line.startsWith("data: ")) {
          String payload = line.substring("data: ".length()).trim();
          if ("[DONE]".equals(payload)) break;

          // Minimal parse for delta content; for production use a JSON parser
          // Find: "content":"..."
          String marker = "\"content\":";
          int i = payload.indexOf(marker);
          if (i >= 0) {
            int start = payload.indexOf('"', i + marker.length());
            if (start >= 0) {
              int end = payload.indexOf('"', start + 1);
              if (end > start) {
                String delta = payload.substring(start + 1, end);
                if (!delta.isEmpty()) {
                  consumer.onDelta(delta);
                }
              }
            }
          }
        }
      }
    }
    consumer.onDone();
  }

  private static String jsonString(String s) {
    if (s == null) return "null";
    String esc = s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n");
    return "\"" + esc + "\"";
  }

  public interface StreamConsumer {
    void onDelta(String chunk);
    void onDone();
  }
}