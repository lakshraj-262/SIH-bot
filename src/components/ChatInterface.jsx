import React, { useState, useEffect, useRef } from 'react';
import { Box, Typography, Paper, Avatar, CircularProgress, InputBase, IconButton } from '@mui/material';
import { Send as SendIcon, Person as PersonIcon, SmartToy as AIIcon } from '@mui/icons-material';
import axios from 'axios';


const ChatInterface = ({ currentView }) => {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const messagesEndRef = useRef(null);
  const sseRef = useRef(null);
  // TTS state for streaming
  const ttsBufferRef = useRef('');
  const ttsSpeakingRef = useRef(false);
  const ttsQueueRef = useRef([]);

  // Streaming metrics
  const [metrics, setMetrics] = useState({ startAt: null, firstAt: null, doneAt: null, chars: 0 });

  // Sanitize user-typed text to avoid duplicated tokens like "It's's" or "you you" and excessive punctuation
  const sanitizeUserText = (text) => {
    if (!text) return text;
    let t = text;
    // 1) Normalize spaces
    t = t.replace(/\s+/g, ' ');
    // 2) Collapse punctuation runs to a single char (e.g., !!! -> !, ?? -> ?)
    t = t.replace(/([!?.])\1+/g, '$1');
    // 3) Fix doubled possessive: It's's -> It's (also works for names)
    t = t.replace(/([A-Za-z])(?:'s){2,}\b/g, "$1's");
    // 4) Tokenize words and punctuation, remove consecutive duplicate tokens (case-insensitive)
    const tokens = t.match(/([A-Za-z]+'s|[A-Za-z]+|[!?.]+|[,;:]+|\S)/g) || [t];
    const out = [];
    for (let i = 0; i < tokens.length; i++) {
      let tok = tokens[i];
      // For glued word duplicates like nicenice/youyou: if word length even and halves equal -> collapse
      if (/^[A-Za-z]+$/.test(tok) && tok.length % 2 === 0) {
        const half = tok.length / 2;
        const a = tok.slice(0, half);
        const b = tok.slice(half);
        if (a.toLowerCase() === b.toLowerCase()) tok = a;
      }
      // Reduce repeated single-letter words: II -> I
      if (/^[A-Za-z]$/.test(tok) && i + 1 < tokens.length && tokens[i + 1].toLowerCase() === tok.toLowerCase()) {
        // skip next duplicate single-letter token
        i += 1;
      }
      // Skip if same as previous token ignoring case (avoids word word and or or)
      if (out.length && out[out.length - 1].toLowerCase() === tok.toLowerCase()) continue;
      out.push(tok);
    }
    // 5) Rejoin with basic spacing rules
    let s = out.join(' ');
    // Fix spaces before punctuation
    s = s.replace(/\s+([!?,.;:])/g, '$1');
    // Fix no space after sentence punctuation when followed by a word
    s = s.replace(/([!?.])(\w)/g, '$1 $2');
    return s.trim();
  };

  // Merge incoming SSE chunk text with existing AI message, removing overlap/duplicates
  const mergeStreamChunk = (prevText, chunk) => {
    const prev = prevText || '';
    let add = chunk || '';
    if (!add) return prev;
    // If server sends cumulative text each event, prefer the cumulative content
    if (add.startsWith(prev)) return add;
    // If chunk already appears in previous text, skip
    if (prev.includes(add)) return prev;
    // Trim exact overlap between previous suffix and new prefix
    const maxLookback = Math.min(1000, prev.length, add.length);
    for (let k = maxLookback; k > 0; k--) {
      if (prev.slice(-k) === add.slice(0, k)) {
        add = add.slice(k);
        break;
      }
    }
    // Ensure we don't glue words at boundary; add a space only when both sides are alphanumeric
    const left = prev.slice(-1);
    const right = add.slice(0, 1);
    const isWordChar = (ch) => /[A-Za-z0-9]/.test(ch || '');
    const shouldInsertSpace = isWordChar(left) && isWordChar(right) && left !== "'" && right !== "'" && left !== '-' && right !== '-';
    return shouldInsertSpace ? (prev + ' ' + add) : (prev + add);
  };

  useEffect(() => {
    // Load recent messages when chat view becomes active
    if (currentView === 'chat') {
      fetchRecentMessages();
    }
  }, [currentView]);

  useEffect(() => {
    // Scroll to bottom whenever messages change
    scrollToBottom();
  }, [messages]);

  const fetchRecentMessages = async () => {
    try {
      console.log('Attempting to fetch recent messages from backend...');
      const response = await axios.get('/api/chat/recent');
      console.log('Successfully received response:', response);
      // Convert voice commands to chat message format
      const chatMessages = response.data.map(command => ([
        { text: command.commandText, sender: 'user', timestamp: command.timestamp },
        { text: command.response, sender: 'ai', timestamp: command.timestamp }
      ])).flat();
      setMessages(chatMessages);
    } catch (error) {
      console.error('Error fetching recent messages:', error);
      console.error('Error details:', {
        message: error.message,
        status: error.response?.status,
        statusText: error.response?.statusText,
        data: error.response?.data,
        config: error.config
      });
      // Add a welcome message if we can't fetch from the server
      setMessages([
        { 
          text: 'Welcome to the AI Assistant! It seems the backend server is not responding. You can still type messages, but responses will be simulated.', 
          sender: 'ai', 
          timestamp: new Date().toISOString() 
        }
      ]);
    }
  };

  // --- Streaming TTS helpers ---
  const speakText = (text) => {
    if (!text || !('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance(text);
    // Apply globally saved voice, rate, pitch, volume
    applyVoiceSettingsToUtterance(u);
    u.onstart = () => { ttsSpeakingRef.current = true; };
    u.onend = () => {
      ttsSpeakingRef.current = false;
      // Play next in queue
      if (ttsQueueRef.current.length > 0) {
        const next = ttsQueueRef.current.shift();
        speakText(next);
      }
    };
    window.speechSynthesis.speak(u);
  };

  const enqueueTTS = (text) => {
    if (!text) return;
    if (ttsSpeakingRef.current) ttsQueueRef.current.push(text);
    else speakText(text);
  };

  const handleStreamingTTS = (chunk) => {
    ttsBufferRef.current += chunk;
    // Detect sentence boundaries to speak partial sentences
    const parts = ttsBufferRef.current.split(/([\.\?!]+\s)/);
    if (parts.length > 1) {
      // Reconstruct pairs: sentence + boundary
      let consumedLen = 0;
      for (let i = 0; i + 1 < parts.length; i += 2) {
        const sentence = (parts[i] + parts[i + 1]).trim();
        if (sentence) enqueueTTS(sentence);
        consumedLen += parts[i].length + parts[i + 1].length;
      }
      ttsBufferRef.current = ttsBufferRef.current.slice(consumedLen);
    }
  };

  const flushTTS = () => {
    const remaining = ttsBufferRef.current.trim();
    if (remaining) enqueueTTS(remaining);
    ttsBufferRef.current = '';
  };

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  // Handle messages from VoiceToChat component
  const handleVoiceMessage = (message) => {
    const formattedMessage = {
      text: message.content,
      sender: message.type,
      timestamp: message.timestamp.toISOString()
    };
    setMessages(prevMessages => [...prevMessages, formattedMessage]);
  };

  const handleSendMessage = async () => {
    if (!input.trim()) return;
    const cleaned = sanitizeUserText(input.trim());

    // Add user message to chat
    const userMessage = { text: cleaned, sender: 'user', timestamp: new Date().toISOString() };
    setMessages([...messages, userMessage]);
    
    // Clear input and set loading
    const userInput = cleaned;
    setInput('');
    setLoading(true);
    setMetrics({ startAt: Date.now(), firstAt: null, doneAt: null, chars: 0 });
    
    // Close any previous stream
    if (sseRef.current) {
      try { sseRef.current.close(); } catch (_) {}
      sseRef.current = null;
    }

    // Create placeholder AI message to fill with tokens
    const placeholderIndex = messages.length + 1; // after adding user message
    setMessages(prev => [
      ...prev,
      { text: '', sender: 'ai', timestamp: new Date().toISOString() }
    ]);

    try {
      console.log('Starting SSE stream to backend:', { message: userInput });
      const url = `/api/chat/stream?message=${encodeURIComponent(userInput)}`;
      const es = new EventSource(url);
      sseRef.current = es;

      es.onmessage = (e) => {
        const chunk = e.data;
        if (!chunk || chunk === '[DONE]') return; // 'done' event is handled separately
        setMetrics(prev => ({
          startAt: prev.startAt || Date.now(),
          firstAt: prev.firstAt || Date.now(),
          doneAt: null,
          chars: (prev.chars || 0) + chunk.length
        }));
        setMessages(prev => {
          const updated = [...prev];
          const aiMsg = updated[placeholderIndex];
          if (aiMsg) {
            aiMsg.text = mergeStreamChunk(aiMsg.text || '', chunk);
          }
          return updated;
        });
        // Progressive TTS: speak sentences as they complete
        handleStreamingTTS(chunk);
      };

      es.addEventListener('done', () => {
        setLoading(false);
        try { es.close(); } catch (_) {}
        if (sseRef.current === es) sseRef.current = null;
        // Speak any remaining buffered text
        flushTTS();
        setMetrics(prev => ({ ...prev, doneAt: Date.now() }));
      });

      es.onerror = (err) => {
        console.error('SSE error:', err);
        setLoading(false);
        try { es.close(); } catch (_) {}
        if (sseRef.current === es) sseRef.current = null;
        setMetrics(prev => ({ ...prev, doneAt: Date.now() }));
        // Optional: append a small error note to the AI message when stream fails
        setMessages(prev => {
          const updated = [...prev];
          const aiMsg = updated[placeholderIndex];
          if (aiMsg && !aiMsg.text) {
            aiMsg.text = 'Sorry, streaming failed.';
          }
          return updated;
        });
      };
    } catch (error) {
      console.error('Failed to start SSE:', error);
      setLoading(false);
      setMetrics(prev => ({ ...prev, doneAt: Date.now() }));
      // Fallback: append a generic error message
      setMessages(prev => [...prev, { text: 'Sorry, I could not connect to the streaming endpoint.', sender: 'ai', timestamp: new Date().toISOString() }]);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  // Cleanup SSE when component unmounts
  useEffect(() => {
    return () => {
      if (sseRef.current) {
        try { sseRef.current.close(); } catch (_) {}
        sseRef.current = null;
      }
    };
  }, []);

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', p: 2, position: 'relative' }}>
      <Typography variant="h5" gutterBottom>
        Chat with AI Assistant
      </Typography>
      
      <Paper 
        elevation={3} 
        sx={{ 
          flexGrow: 1, 
          mb: 2, 
          p: 2, 
          overflow: 'auto',
          display: 'flex',
          flexDirection: 'column',
          maxHeight: 'calc(100vh - 200px)'
        }}
      >
        {messages.length === 0 ? (
          <Typography variant="body1" color="text.secondary" sx={{ textAlign: 'center', mt: 10 }}>
            No messages yet. Start a conversation!
          </Typography>
        ) : (
          messages.map((message, index) => (
            <Box 
              key={index} 
              sx={{ 
                display: 'flex', 
                mb: 2,
                alignSelf: message.sender === 'user' ? 'flex-end' : 'flex-start',
                maxWidth: '80%'
              }}
            >
              {message.sender === 'ai' && (
                <Avatar sx={{ bgcolor: 'primary.main', mr: 1 }}>
                  <AIIcon />
                </Avatar>
              )}
              
              <Paper 
                elevation={1} 
                sx={{ 
                  p: 1.5, 
                  bgcolor: message.sender === 'user' ? 'primary.light' : 'background.paper',
                  color: message.sender === 'user' ? 'primary.contrastText' : 'text.primary',
                  borderRadius: 2
                }}
              >
                <Typography variant="body1">{message.text}</Typography>
                <Typography variant="caption" color={message.sender === 'user' ? 'primary.contrastText' : 'text.secondary'} sx={{ opacity: 0.7 }}>
                  {new Date(message.timestamp).toLocaleTimeString()}
                </Typography>
              </Paper>
              
              {message.sender === 'user' && (
                <Avatar sx={{ bgcolor: 'secondary.main', ml: 1 }}>
                  <PersonIcon />
                </Avatar>
              )}
            </Box>
          ))
        )}
        <div ref={messagesEndRef} />
      </Paper>
      
      <Paper elevation={3} sx={{ display: 'flex', alignItems: 'center', p: 1, borderRadius: 999, border: '1px solid', borderColor: 'divider' }}>
        <InputBase
          placeholder="Type your message..."
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={loading}
          sx={{ flexGrow: 1, px: 1, py: 0.5 }}
          multiline
          maxRows={4}
      />
      <IconButton color="primary" onClick={handleSendMessage} disabled={loading || !input.trim()}>
        {loading ? <CircularProgress size={22} /> : <SendIcon />}
      </IconButton>
    </Paper>

    {/* Live response metrics */}
    <Box sx={{ mt: 1, minHeight: 22 }}>
      <Typography variant="caption" color="text.secondary">
        {(() => {
          const { startAt, firstAt, doneAt, chars } = metrics || {};
          if (!startAt) return '';
          const now = Date.now();
          const latencyMs = firstAt ? (firstAt - startAt) : (loading ? (now - startAt) : null);
          const elapsedMs = (doneAt || (firstAt ? now : null)) && firstAt ? ((doneAt || now) - firstAt) : null;
          const speed = elapsedMs && elapsedMs > 0 ? (chars / (elapsedMs / 1000)) : null;
          const parts = [];
          if (latencyMs != null) parts.push(`Latency: ${(latencyMs/1000).toFixed(2)}s`);
          if (elapsedMs != null) parts.push(`Time: ${(elapsedMs/1000).toFixed(2)}s`);
          if (speed != null) parts.push(`Speed: ${speed.toFixed(1)} chars/s`);
          return parts.join(' • ');
        })()}
      </Typography>
    </Box>

    
  </Box>
);

};
export default ChatInterface;