import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

export function PublicApplicationDialog({
    application,
    availability,
    image,
    onClose,
    onSignIn,
    onRegister
}) {
    const dialogRef = useRef(null);

    useEffect(() => {
        const dialog = dialogRef.current;

        if (application && dialog && !dialog.open) {
            dialog.showModal();
        }

        if (!application && dialog?.open) {
            dialog.close();
        }
    }, [application]);

    function handleAuthentication(callback) {
        const applicationId = application.id;

        dialogRef.current?.close();
        onClose();

        callback({ applicationId });
    }

    return (
        <dialog
            ref={dialogRef}
            className="public-application-dialog"
            aria-labelledby="public-application-dialog-title"
            onClose={onClose}
            onClick={event => {
                if (event.target === event.currentTarget) {
                    dialogRef.current?.close();
                }
            }}
        >
            {application && (
                <div className="public-dialog-content">
                    <button
                        type="button"
                        className="public-dialog-close"
                        aria-label="Close application information"
                        onClick={() => dialogRef.current?.close()}
                    >
                        <X size={22} aria-hidden="true" />
                    </button>

                    {image && (
                        <img
                            className="public-dialog-image"
                            src={image}
                            alt=""
                        />
                    )}

                    <h2 id="public-application-dialog-title">
                        {application.name}
                    </h2>

                    <p className="public-dialog-description">
                        {application.description}
                    </p>

                    <p className="public-dialog-availability">
                        {availability}
                    </p>

                    <div className="public-product-actions">
                        <button
                            type="button"
                            className="public-primary"
                            onClick={() =>
                                handleAuthentication(onSignIn)
                            }
                        >
                            Sign In
                        </button>

                        <button
                            type="button"
                            className="public-secondary"
                            onClick={() =>
                                handleAuthentication(onRegister)
                            }
                        >
                            Register
                        </button>
                    </div>
                </div>
            )}
        </dialog>
    );
}
