interface PageHeaderProps {
  title: string;
  description?: string;
}

export function PageHeader({ title, description }: PageHeaderProps) {
  return (
    <div>
      <h1
        className="text-4xl font-normal tracking-[-0.04em] text-foreground md:text-5xl"
        style={{ fontFamily: "var(--font-fraunces)", lineHeight: "1.05" }}
      >
        {title}
      </h1>
      {description && (
        <p className="mt-2 max-w-xl text-base leading-7 text-muted-foreground md:text-lg">
          {description}
        </p>
      )}
    </div>
  );
}
