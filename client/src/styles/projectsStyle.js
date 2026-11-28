export const classes = {
  pageHeadline: {
    textAlign: "center",
    marginTop: "50px",
    marginBottom: "50px",
  },
  mainGrid: {
    display: "flex",
    justifyContent: "center",
    marginTop: "50px",
    width: "100%",
    marginLeft: "auto",
  },
  projectListItem: {
    margin: "20px 5px 0 5px",
    border: "1px solid var(--color-divider)",
    borderRadius: "12px",
    padding: "20px 0 5px",
    textAlign: "center",
    cursor: "pointer",
  },
  newProjectModalMainGrid: {
    padding: "20px 0",
  },
  newProjectModalFormGrid: {
    display: "flex",
    flexDirection: "column",
  },
  newProjectModalButtonGrid: {
    display: "flex",
    justifyContent: "flex-end",
  },
  newProjectModalApplyButton: {
    display: "inline",
    alignSelf: "flex-end",
  },
  tableRow:{
    display: "flex",
    justifyContent: "space-around",
    width: "inherit",
  },
  tableRowGrid:{
    width: "100%", 
    backgroundColor: "var(--color-text-primary)"
  },
  tableCellGrid:{
    padding:"0 5px",
    textAlign:"center",
  },
  tableCell:{
    borderBottom:"none",
    textAlign:"center",
  },
  tableMoreInfoGrid:{
    display: "flex",
    justifyContent:"space-around"
  },
  sxTableCell:{
    border: "none",
    "& fieldset": { border: "none" },
  }
};
