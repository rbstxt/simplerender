/** The name of a job's file, without what file systems refuse. */
export const fileName = ({ title }) => title.replace(/[\\/:*?"<>|\n]+/g, " ").trim() || "intro";
