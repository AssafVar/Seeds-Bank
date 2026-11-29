import React from "react";
import FormDialog from "../projects/FormDialog.jsx";
import NewprojectForm from "../forms/NewprojectForm.jsx";

// The New project dialog. `handleModal` is called on every close (cancel, Esc,
// close button, success); `onCreated` only after a project was saved.
function ProjectModal({ isOpenModal, handleModal, onCreated }) {
  return (
    <FormDialog open={isOpenModal} title="New project" titleId="new-project-title" onClose={handleModal} maxWidth="xs">
      <NewprojectForm onClose={handleModal} onCreated={onCreated} />
    </FormDialog>
  );
}

export default ProjectModal;
