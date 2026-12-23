import { useState } from 'react';
import { ago, api, useLoad } from '../api';
import { useKeptText } from '../keep';
import { Badge, Empty, Err, Md, useAction, sure } from '../ui';

interface Post {
  id: string;
  body: string;
  pinned: boolean;
  assignmentId: string | null;
  authorName: string;
  authorRole: string;
  createdAt: string;
  comments: { id: string; body: string; createdAt: string; authorName: string }[];
}

export function Stream({ classId, canPost }: { classId: string; canPost: boolean }) {
  const { data, error, reload } = useLoad<Post[]>(`/classes/${classId}/posts`);
  const [body, setBody] = useKeptText(`post:${classId}`);
  const [pinned, setPinned] = useState(false);
  const a = useAction();
  const post = () =>
    a.run(async () => {
      await api('POST', `/classes/${classId}/posts`, { body, pinned });
      setBody('');
      setPinned(false);
      reload();
    });
  return (
    <div className="stream">
      {canPost && (
        <div className="card">
          <textarea aria-label="Post to the class" rows={3} placeholder="Share an announcement, a reading or a reminder. Markdown works." value={body} onChange={(e) => setBody(e.target.value)} />
          <div className="row between">
            <label className="check">
              <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} /> Pin to top
            </label>
            <button className="primary" disabled={!body.trim() || a.busy} onClick={post}>
              Post
            </button>
          </div>
          <Err msg={a.error} />
        </div>
      )}
      <Err msg={error} />
      {data && data.length === 0 && <Empty>Nothing posted yet.</Empty>}
      {(data ?? []).map((p) => (
        <PostCard key={p.id} p={p} canModerate={canPost} reload={reload} />
      ))}
    </div>
  );
}

function PostCard({ p, canModerate, reload }: { p: Post; canModerate: boolean; reload: () => void }) {
  const [reply, setReply] = useKeptText(`reply:${p.id}`);
  const a = useAction();
  return (
    <div className={p.pinned ? 'card post pinned' : 'card post'}>
      <div className="row between">
        <div>
          <strong>{p.authorName}</strong> <span className="muted small">· {ago(p.createdAt)}</span> {p.pinned && <Badge tone="info">Pinned</Badge>}
        </div>
        {canModerate && (
          <div className="row">
            <button className="link" onClick={() => a.run(async () => (await api('PUT', `/posts/${p.id}`, { pinned: !p.pinned }), reload()))}>
              {p.pinned ? 'Unpin' : 'Pin'}
            </button>
            <button className="link danger" onClick={() => sure('Delete this post and its comments?', 'Delete post', () => a.run(async () => (await api('DELETE', `/posts/${p.id}`), reload())))}>
              Delete
            </button>
          </div>
        )}
      </div>
      <Md text={p.body} />
      {p.assignmentId && (
        <a className="button small" href={`#/assignment/${p.assignmentId}`}>
          Open assignment
        </a>
      )}
      {p.comments.length > 0 && (
        <div className="comments">
          {p.comments.map((c) => (
            <div key={c.id} className="comment">
              <strong>{c.authorName}</strong> {c.body} <span className="muted small">· {ago(c.createdAt)}</span>
            </div>
          ))}
        </div>
      )}
      <div className="row">
        <input aria-label="Add a comment" placeholder="Add a comment" value={reply} onChange={(e) => setReply(e.target.value)} />
        <button
          disabled={!reply.trim() || a.busy}
          onClick={() =>
            a.run(async () => {
              await api('POST', `/posts/${p.id}/comments`, { body: reply });
              setReply('');
              reload();
            })
          }
        >
          Reply
        </button>
      </div>
      <Err msg={a.error} />
    </div>
  );
}
