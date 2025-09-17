package your.pkg.chat.dto;

public class ChatMessageResponse {
  private String response;

  public ChatMessageResponse() {}
  public ChatMessageResponse(String response) { this.response = response; }

  public String getResponse() { return response; }
  public void setResponse(String response) { this.response = response; }
}