import React from 'react';
import ChatInterface from './components/ChatInterface';

const App = () => {
  return (
    <div style={{ height: '100vh' }}>
      {/* Pass currentView='chat' so ChatInterface loads history and voice overlay is active */}
      <ChatInterface currentView="chat" />
    </div>
  );
};

export default App;