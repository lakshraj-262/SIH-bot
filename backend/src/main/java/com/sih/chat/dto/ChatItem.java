package your.pkg.chat.dto;

public class ChatItem {
  private String commandText;
  private String response;
  private String timestamp;

  public ChatItem() {}

  public ChatItem(String commandText, String response, String timestamp) {
    this.commandText = commandText;
    this.response = response;
    this.timestamp = timestamp;
  }

  public String getCommandText() { return commandText; }
  public void setCommandText(String commandText) { this.commandText = commandText; }

  public String getResponse() { return response; }
  public void setResponse(String response) { this.response = response; }

  public String getTimestamp() { return timestamp; }
  public void setTimestamp(String timestamp) { this.timestamp = timestamp; }
}