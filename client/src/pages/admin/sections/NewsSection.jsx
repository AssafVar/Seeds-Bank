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
import { createNewsPost, deleteNewsPost, getNews, updateNewsPost } from "../../../services/serverCalls";

const emptyForm = { title: "", body: "" };

const columns = [
  {
    key: "title",
    header: "Title",
    cellSx: { maxWidth: 160 },
    render: (post) => (
      <Typography variant="body2" noWrap>
        {post.title}
      </Typography>
    ),
  },
  {
    key: "body",
    header: "Body",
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
    if (editingId !== null) {
      const success = await updateNewsPost(editingId, form.title, form.body);
      setMessage(success ? "Saved" : "Failed to save");
      if (success) {
        await load();
        close();
      }
    } else {
      const created = await createNewsPost(form.title, form.body);
      setMessage(created ? "Published" : "Failed to publish");
      if (created) {
        setPosts([created, ...posts]);
        close();
      }
    }
    setIsSaving(false);
    setTimeout(() => setMessage(""), 2000);
  };

  const handleDelete = async (id) => {
    setDeletingId(id);
    const success = await deleteNewsPost(id);
    setDeletingId(null);
    if (success) {
      setPosts(posts.filter((post) => post.id !== id));
      if (editingId === id) close();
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
        />
        <EditPanel
          open={isOpen}
          onClose={close}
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
    </Box>
  );
}

export default NewsSection;
