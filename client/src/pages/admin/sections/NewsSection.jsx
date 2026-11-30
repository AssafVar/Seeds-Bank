import { useEffect, useState } from "react";
import Box from "@mui/material/Box";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { classes } from "../../../styles/adminStyle.js";
import CrudTable from "../../../components/admin/CrudTable.jsx";
import EditPanel from "../../../components/admin/EditPanel.jsx";
import SectionHeader from "../../../components/admin/SectionHeader.jsx";
import Spinner from "../../../components/common/Spinner.jsx";
import useEditPanel from "../../../hooks/useEditPanel";
import Toast, { useToast } from "../../../components/common/Toast.jsx";
import { createNewsPost, deleteNewsPost, getNews, updateNewsPost } from "../../../services/serverCalls";

const emptyForm = { title: "", body: "" };

const columns = [
  {
    key: "title",
    header: "Title",
    // On phones the cell takes what the pinned Actions column leaves, so long titles end in "…".
    cellSx: { maxWidth: { xs: "calc(100vw - 170px)", sm: 160 } },
    render: (post) => (
      <>
        <Typography variant="body2" noWrap>
          {post.title}
        </Typography>
        {/* Phones have no Body column; its first line sits under the title. */}
        <Typography variant="caption" color="text.secondary" noWrap aria-hidden sx={{ display: { xs: "block", sm: "none" } }}>
          {post.body}
        </Typography>
      </>
    ),
  },
  {
    key: "body",
    header: "Body",
    hideBelow: "sm",
    cellSx: { maxWidth: 280 },
    render: (post) => (
      <Typography variant="body2" noWrap>
        {post.body}
      </Typography>
    ),
  },
];

function NewsSection() {
  const [isLoading, setIsLoading] = useState(true);
  const [posts, setPosts] = useState([]);
  const [message, setMessage] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const { toast, showToast, closeToast } = useToast();

  const { isOpen, editing, form, setForm, openNew, openRow, close } = useEditPanel({
    rows: posts,
    ready: !isLoading,
    emptyForm,
    toForm: (post) => ({ title: post.title, body: post.body }),
  });
  const editingId = editing?.id ?? null;

  const load = async () => {
    const data = await getNews();
    if (data) setPosts(data);
  };

  useEffect(() => {
    getNews().then((data) => {
      if (data) setPosts(data);
      setIsLoading(false);
    });
  }, []);

  const handleSave = async () => {
    if (!form.title || !form.body) return;
    setIsSaving(true);
    setMessage("");
    if (editingId !== null) {
      const success = await updateNewsPost(editingId, form.title, form.body);
      if (success) {
        await load();
        close();
        showToast("Post saved");
      } else {
        setMessage("Couldn't save. Try again.");
      }
    } else {
      const created = await createNewsPost(form.title, form.body);
      if (created) {
        setPosts([created, ...posts]);
        close();
        showToast("Post published");
      } else {
        setMessage("Couldn't publish. Try again.");
      }
    }
    setIsSaving(false);
  };

  const handleDelete = async (id) => {
    setDeletingId(id);
    const success = await deleteNewsPost(id);
    setDeletingId(null);
    if (success) {
      setPosts(posts.filter((post) => post.id !== id));
      if (editingId === id) close();
      showToast("Post deleted");
    } else {
      showToast("Couldn't delete the post. Try again.", "error");
    }
  };

  if (isLoading) {
    return (
      <Box style={classes.sectionBox}>
        <Spinner />
      </Box>
    );
  }

  return (
    <Box style={classes.sectionBox}>
      <SectionHeader title="News posts" buttonLabel="New post" onAdd={openNew} />
        <CrudTable
          columns={columns}
          rows={posts}
          getRowId={(post) => post.id}
          getRowLabel={(post) => post.title}
          selectedId={editingId}
          onEdit={openRow}
          onRowClick={openRow}
          onDelete={handleDelete}
          deletingId={deletingId}
          emptyText="No posts yet."
          deleteNoun="post"
        />
        <EditPanel
          open={isOpen}
          onClose={() => {
            setMessage("");
            close();
          }}
          title={editingId !== null ? "Edit post" : "New post"}
          onDelete={editingId !== null ? () => handleDelete(editingId) : undefined}
          deleteNoun="post"
          message={message}
          onSave={handleSave}
          saveLabel={editingId !== null ? "Save" : "Publish"}
          saving={isSaving}
          saveDisabled={!form.title || !form.body || isSaving}
        >
          <TextField label="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          <TextField
            label="Body"
            multiline
            minRows={3}
            value={form.body}
            onChange={(e) => setForm({ ...form, body: e.target.value })}
          />
        </EditPanel>
        <Toast toast={toast} onClose={closeToast} />
    </Box>
  );
}

export default NewsSection;
