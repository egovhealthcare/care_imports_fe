interface ImportsPlaceholderProps {
  title: string;
  description?: string;
}

export default function ImportsPlaceholder({
  title,
  description,
}: ImportsPlaceholderProps) {
  return (
    <div className="border border-dashed border-border rounded-lg p-8 text-center bg-muted">
      <h2 className="text-lg font-semibold text-foreground">{title}</h2>
      <p className="text-sm text-muted-foreground mt-2">
        {description || "This importer will be available soon."}
      </p>
    </div>
  );
}
