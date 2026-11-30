import React from "react";
import { useOutletContext } from "react-router-dom";
import FieldsList from "../../components/projects/FieldsList.jsx";

// The Fields section of a project. The header and tabs come from ProjectLayout.
function FieldsPage() {
  const { userId, projectId } = useOutletContext();
  return <FieldsList userId={userId} projectId={projectId} />;
}

export default FieldsPage;
