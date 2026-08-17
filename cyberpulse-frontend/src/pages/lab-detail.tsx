import { useCallback, useState } from 'react';
import { useParams, useLocation } from 'wouter';
import { LabWorkspace } from '@/components/LabWorkspace';
import { labs } from '@/data/labs';

export default function LabDetailPage() {
  const { labId } = useParams<{ labId: string }>();
  const [, navigate] = useLocation();
  const [, setProgressVersion] = useState(0);

  const refresh = useCallback(() => {
    setProgressVersion((v) => v + 1);
  }, []);

  const lab = labId ? labs.find((l) => l.id === labId) : null;

  if (!lab) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <div className="flex-1 flex items-center justify-center text-muted-foreground">
          Lab not found.
        </div>
      </div>
    );
  }

  return (
    <LabWorkspace
      lab={lab}
      onBack={() => navigate('/dashboard')}
      onProgressChanged={refresh}
    />
  );
}
