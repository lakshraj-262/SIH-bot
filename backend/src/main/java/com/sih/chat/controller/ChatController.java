package your.pkg.chat.controller;

import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import your.pkg.chat.dto.ChatItem;
import your.pkg.chat.dto.ChatMessageRequest;
import your.pkg.chat.dto.ChatMessageResponse;
import your.pkg.chat.service.ChatService;
import your.pkg.chat.service.OpenAIClient;

import java.io.IOException;
import java.util.List;
import java.util.concurrent.Executors;

@RestController
@RequestMapping("/api/chat")
public class ChatController {

  private final ChatService chatService;
  private final OpenAIClient openAI;

  public ChatController(ChatService chatService, OpenAIClient openAI) {
    this.chatService = chatService;
    this.openAI = openAI;
  }

  // GET /api/chat/recent
  @GetMapping("/recent")
  public List<ChatItem> recent() {
    return chatService.listRecent();
  }

  // POST /api/chat/message (non-stream)
  @PostMapping("/message")
  public ChatMessageResponse message(@RequestBody ChatMessageRequest req) throws IOException {
    String userMessage = req.getMessage();
    if (userMessage == null || userMessage.trim().isEmpty()) {
      return new ChatMessageResponse("");
    }
    String aiText = openAI.complete(userMessage);
    chatService.add(userMessage, aiText);
    return new ChatMessageResponse(aiText);
  }

  // GET /api/chat/stream?message=...
  @GetMapping(path = "/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
  public SseEmitter stream(@RequestParam("message") String message) {
    SseEmitter emitter = new SseEmitter(0L);

    Executors.newSingleThreadExecutor().submit(() -> {
      StringBuilder full = new StringBuilder();
      try {
        // Establish stream quickly (optional comment line)
        emitter.send(SseEmitter.event().comment("ok"));

        openAI.stream(message, new OpenAIClient.StreamConsumer() {
          @Override
          public void onDelta(String chunk) {
            try {
              full.append(chunk);
              // Send chunk as default message event (the frontend reads e.data)
              emitter.send(SseEmitter.event().data(chunk));
            } catch (IOException e) {
              // Stop on client disconnect
              try { emitter.completeWithError(e); } catch (Exception ignored) {}
            }
          }

          @Override
          public void onDone() {
            try {
              // Save full response to recent
              chatService.add(message, full.toString());
              // Send explicit "done" event that ChatInterface listens for
              emitter.send(SseEmitter.event().name("done").data("done"));
              emitter.complete();
            } catch (IOException e) {
              try { emitter.completeWithError(e); } catch (Exception ignored) {}
            }
          }
        });

      } catch (Exception ex) {
        try {
          emitter.send(SseEmitter.event().name("done").data("error"));
        } catch (Exception ignored) {}
        emitter.completeWithError(ex);
      }
    });

    return emitter;
  }
}