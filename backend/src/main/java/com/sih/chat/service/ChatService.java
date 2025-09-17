package your.pkg.chat.service;

import org.springframework.stereotype.Service;
import your.pkg.chat.dto.ChatItem;

import java.time.Instant;
import java.util.Collections;
import java.util.LinkedList;
import java.util.List;

@Service
public class ChatService {
  private static final int MAX_RECENT = 100;
  private final LinkedList<ChatItem> recent = new LinkedList<>();

  public synchronized void add(String commandText, String response) {
    String ts = Instant.now().toString();
    recent.add(new ChatItem(commandText, response, ts));
    while (recent.size() > MAX_RECENT) recent.removeFirst();
  }

  public synchronized List<ChatItem> listRecent() {
    return Collections.unmodifiableList(recent);
  }
}