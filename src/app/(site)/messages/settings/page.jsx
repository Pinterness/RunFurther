import Link from 'next/link';
import ChatSettings from '../../../../components/site/chat/ChatSettings';
import '../../../../components/site/community.css';

export const metadata = { title: 'Cài đặt tin nhắn' };

export default function MessageSettingsPage() {
  return <div className="chat-shell" aria-labelledby="message-settings-title">
    <div className="runner-page-heading">
      <h1 id="message-settings-title">Cài đặt tin nhắn</h1>
      <Link className="text-action" href="/messages">Về hộp thư</Link>
    </div>
    <ChatSettings />
  </div>;
}
